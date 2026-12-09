import type {
	Derivation,
	Finding,
	QualificationContext,
	QualificationDefinition,
	QualificationPass,
	QualificationProjection,
	QualificationResult,
	QualifierEventMap,
	QualifierInterface,
	QualifierOptions,
	Ruling,
} from './types.js'
import type { AuditFault, FieldPath, OptionFieldsFor } from '@orkestrel/contract'
import type { EmitterErrorHandler, EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type {
	ReasonInterface,
	ReasonRefusal,
	ReasonResult,
	ReasonValidationResult,
	Subject,
	SubjectAdmission,
} from '@orkestrel/reason'
import { cloneReasonResult } from './cloners.js'
import { DEFAULT_QUALIFIER_VALIDATE, QUALIFICATION_KEY } from './constants.js'
import { QualifierError } from './errors.js'
import {
	assertSubject,
	collectPassRefusals,
	describeEmptyLogicalPasses,
	describeMissingReferences,
	describeReservedConclusions,
	describeUnknownTokens,
	describeUnreadDerivations,
	deriveFindingEligibility,
	deriveScopeEligibilities,
	expandPassFaults,
	findMessageTokens,
	mapEngineError,
	mergeQualificationContext,
	qualificationToRecord,
	quantitativeResultToDerivation,
	reasonResultToProjection,
	rulingToFinding,
	scanDefinitionShape,
} from './helpers.js'
import { isDefinitionMetadata, isQualificationDefinition, isRuling } from './validators.js'
import {
	defaultOption,
	isArray,
	isBoolean,
	isFunction,
	isObject,
	isRecord,
	isString,
	optionalOption,
	pickDefined,
	resolveOptions,
} from '@orkestrel/contract'
import { Emitter } from '@orkestrel/emitter'
import {
	collectVariables,
	createDeductiveReasoner,
	createLogicalReasoner,
	createQuantitativeReasoner,
	createReason,
	createSubjectDoor,
	createSymbolicReasoner,
	DEFAULT_TRACE,
	extractAtoms,
	filterUniqueFaults,
	findDuplicates,
	isContractShape,
	isDefinition,
	matchesFrozenTree,
	nestRefusals,
	scanShape,
} from '@orkestrel/reason'

/**
 * Runs ordered passes over one reason engine and returns eligibility.
 *
 * @remarks
 * The engine is owned when self-created (destroyed on `destroy()`) and borrowed
 * when injected (never destroyed). Semantic validation runs before the first pass
 * whenever the `validate` option is on. `qualify` builds its working subject through
 * copy-on-write overlays only — the caller's `subject` is never mutated, and the
 * qualifier's internal projection is discarded after each call.
 */
export class Qualifier implements QualifierInterface {
	readonly #emitter: Emitter<QualifierEventMap>
	readonly #engine: ReasonInterface
	readonly #owned: boolean
	readonly #validate: boolean
	readonly #trace: boolean
	readonly #door = createSubjectDoor()
	readonly #valid = new WeakSet<QualificationDefinition>()
	readonly #shaped = new WeakSet<QualificationDefinition>()
	readonly #validated = new WeakMap<QualificationDefinition, ReasonValidationResult>()
	readonly #plans = new WeakMap<
		QualificationDefinition,
		{
			readonly frozen: boolean
			readonly rulings: ReadonlyMap<string, readonly Ruling[]>
			readonly lastReaders: readonly number[]
			readonly readsRoot: readonly boolean[]
		}
	>()
	#destroyed = false

	constructor(options?: QualifierOptions) {
		const resolved = resolveOptions(
			options,
			{
				on: optionalOption(
					(value): value is EmitterHooks<QualifierEventMap> =>
						isRecord(value) &&
						Object.values(value).every((hook) => hook === undefined || isFunction(hook)),
				),
				error: optionalOption((value): value is EmitterErrorHandler => isFunction(value)),
				engine: optionalOption(
					(value): value is ReasonInterface =>
						(isObject(value) || isFunction(value)) &&
						!isArray(value) &&
						isFunction(Reflect.get(value, 'reason')) &&
						isFunction(Reflect.get(value, 'validate')),
				),
				validate: defaultOption(isBoolean, DEFAULT_QUALIFIER_VALIDATE),
				trace: defaultOption(isBoolean, DEFAULT_TRACE),
			} satisfies OptionFieldsFor<QualifierOptions>,
			{ door: 'Qualifier' },
		)
		this.#emitter = new Emitter(pickDefined({ on: resolved.on, error: resolved.error }))
		this.#owned = resolved.engine === undefined
		this.#trace = resolved.trace
		this.#engine =
			resolved.engine ??
			createReason({
				reasoners: [
					createQuantitativeReasoner({ trace: resolved.trace }),
					createLogicalReasoner({ trace: resolved.trace }),
					createSymbolicReasoner({ trace: resolved.trace }),
					createDeductiveReasoner({ trace: resolved.trace }),
				],
				bail: false,
			})
		this.#validate = resolved.validate
	}

	/**
	 * Holds the typed observation surface carrying `derive`, `finding`, `qualify`, and
	 * `destroy`.
	 *
	 * @returns The emitter this qualifier owns
	 *
	 * @example
	 * ```ts
	 * import { Qualifier } from '@orkestrel/qualifier'
	 *
	 * const qualifier = new Qualifier()
	 * qualifier.emitter.on('qualify', (result) => console.log(result.eligibility))
	 * qualifier.destroy()
	 * ```
	 */
	get emitter(): EmitterInterface<QualifierEventMap> {
		return this.#emitter
	}

	/**
	 * Qualifies one subject against one authored definition.
	 *
	 * @remarks
	 * Semantic validation runs first when the `validate` option is on, so an invalid
	 * definition throws before any pass runs. Passes run in authored order over a
	 * copy-on-write working subject, and the caller's `subject` is never mutated. A
	 * `shape` on the definition admits the subject through a door first. An unscoped
	 * restriction stops the remaining passes because no later finding can be more severe.
	 * A pass left unread projects nothing and reads `referral`, and the run goes on, so a later
	 * restriction can still outrank it. A refusal stops the run, and so does an answer that
	 * contradicts itself or its pass, which is refused as `malformed`.
	 *
	 * @param subject - The record to qualify
	 * @param definition - The authored qualification definition
	 * @returns A fresh, frozen qualification result
	 * @throws {@link QualifierError} `'DEFINITION'` when validation is enabled and the
	 * definition fails semantic validation, or when the engine rejects a pass as an invalid
	 * definition; `'MISMATCH'` when the subject is not a record or already carries the
	 * reserved `qualification` key; `'DESTROYED'` after `destroy`, or when the engine
	 * reports itself destroyed mid-pass; `'ENGINE'` for every other engine throw
	 *
	 * @example
	 * ```ts
	 * import { createQualificationDefinition, createRuling, Qualifier } from '@orkestrel/qualifier'
	 * import { createAtom, createLogicalDefinition, createRule } from '@orkestrel/reason'
	 *
	 * const gates = createLogicalDefinition('gates', 'Eligibility gates', [
	 *   createRule('licensed', [createAtom('licensed', 'equals', false)], createAtom('blocked', 'equals', true)),
	 * ])
	 * const definition = createQualificationDefinition('standard', 'Standard eligibility', [gates], {
	 *   rulings: [createRuling('license', 'gates', 'licensed', 'restriction')],
	 * })
	 *
	 * const qualifier = new Qualifier()
	 * qualifier.qualify({ id: 'risk-1', licensed: false }, definition).eligibility // 'ineligible'
	 * qualifier.destroy()
	 * ```
	 */
	qualify(subject: Subject, definition: QualificationDefinition): QualificationResult {
		this.#alive()
		if (this.#validate && !this.#valid.has(definition)) {
			const validation = this.validate(definition)
			if (!validation.valid) {
				throw new QualifierError(
					'DEFINITION',
					`Qualification definition is invalid: ${validation.errors.join(', ')}`,
					isRecord(definition) && isString(definition.id) ? { definition: definition.id } : {},
				)
			}
			if (matchesFrozenTree(definition)) this.#valid.add(definition)
		}
		return this.#qualify(subject, definition)
	}

	/**
	 * Validates one authored definition semantically, without running it.
	 *
	 * @remarks
	 * Structural shape is `isQualificationDefinition`'s job. This checks the meaning:
	 * non-empty id and name, at least one valid and uniquely identified pass, valid and
	 * uniquely identified rulings, every ruling reference resolving to a logical pass and one
	 * of its rules, and no pass id shadowing `QUALIFICATION_KEY`. The engine validates each
	 * pass, whose errors carry the pass id. A pass may carry no shape, and a `shape` on the
	 * definition must stand and declare every message token. A logical pass carrying no ruling
	 * and a derivation no later pass reads are warnings rather than errors.
	 *
	 * @param definition - The authored qualification definition
	 * @returns A fresh validation result carrying `valid`, `errors`, and `warnings`
	 * @throws {@link QualifierError} `'DESTROYED'` after `destroy`
	 *
	 * @example
	 * ```ts
	 * import { createQualificationDefinition, Qualifier } from '@orkestrel/qualifier'
	 *
	 * const qualifier = new Qualifier()
	 * qualifier.validate(createQualificationDefinition('empty', 'Empty', []))
	 * // { valid: false, errors: ['Definition must declare at least one pass'], warnings: [] }
	 * qualifier.destroy()
	 * ```
	 */
	validate(definition: QualificationDefinition): ReasonValidationResult {
		this.#alive()
		if (!isRecord(definition)) {
			return { valid: false, errors: ['Definition must be a record'], warnings: [] }
		}
		const frozen = matchesFrozenTree(definition)
		const cached = frozen ? this.#validated.get(definition) : undefined
		if (cached !== undefined) {
			return { valid: cached.valid, errors: [...cached.errors], warnings: [...cached.warnings] }
		}
		const errors: string[] = []
		const warnings: string[] = []
		if (!isString(definition.id) || definition.id.length === 0) {
			errors.push('Definition id must not be empty')
		}
		if (!isString(definition.name) || definition.name.length === 0) {
			errors.push('Definition name must not be empty')
		}
		const authoredPasses: readonly unknown[] = isArray(definition.passes) ? definition.passes : []
		const authoredRulings: unknown = definition.rulings === undefined ? [] : definition.rulings
		if (!isArray(definition.passes)) errors.push('Definition must have a passes array')
		if (!isArray(authoredRulings)) errors.push('Definition rulings must be an array')
		authoredPasses.forEach((pass, index) => {
			if (!isDefinition(pass)) {
				errors.push(`Pass at index ${index} is not a valid qualification pass`)
				return
			}
			if (pass.shape !== undefined) errors.push(`Pass '${pass.id}' may not carry a shape`)
			const validation = this.#validatePass(pass)
			for (const error of validation.errors) errors.push(`${pass.id}: ${error}`)
			for (const warning of validation.warnings) warnings.push(`${pass.id}: ${warning}`)
		})
		const rulingEntries: readonly unknown[] = isArray(authoredRulings) ? authoredRulings : []
		rulingEntries.forEach((ruling, index) => {
			if (!isRuling(ruling)) errors.push(`Ruling at index ${index} is not a valid ruling`)
		})
		// The checks below read only what stood up, so one bad entry cannot throw past its own error.
		const passes = authoredPasses.filter((pass) => isDefinition(pass))
		const rulings = rulingEntries.filter((ruling) => isRuling(ruling))
		const shape = isContractShape(definition.shape) ? definition.shape : undefined
		if (definition.shape !== undefined && shape === undefined) {
			errors.push('Definition shape is not a valid contract shape')
		}
		if (definition.metadata !== undefined && !isDefinitionMetadata(definition.metadata)) {
			errors.push('Definition metadata must be a record of JSON values')
		}
		const readable: QualificationDefinition = {
			id: definition.id,
			name: definition.name,
			passes,
			rulings,
			...(shape === undefined ? {} : { shape }),
		}
		for (const id of findDuplicates(passes)) errors.push(`Duplicate pass id '${id}'`)
		for (const id of findDuplicates(rulings)) errors.push(`Duplicate ruling id '${id}'`)
		for (const reference of describeMissingReferences(readable)) errors.push(reference)
		for (const conclusion of describeReservedConclusions(readable)) errors.push(conclusion)
		const scan = scanDefinitionShape(readable)
		errors.push(...(shape === undefined ? [] : scanShape(shape)), ...scan.errors)
		errors.push(...describeUnknownTokens(readable))
		warnings.push(...scan.warnings)
		if (isArray(definition.passes) && definition.passes.length === 0) {
			errors.push('Definition must declare at least one pass')
		}
		for (const warning of describeEmptyLogicalPasses(readable)) warnings.push(warning)
		for (const warning of describeUnreadDerivations(readable)) warnings.push(warning)
		const validation: ReasonValidationResult = { valid: errors.length === 0, errors, warnings }
		if (frozen) {
			this.#validated.set(definition, {
				valid: validation.valid,
				errors: [...errors],
				warnings: [...warnings],
			})
		}
		return validation
	}

	/**
	 * Destroys this qualifier, idempotently.
	 *
	 * @remarks
	 * An engine this qualifier created is destroyed; an injected engine stays
	 * caller-owned and is left alone. The `destroy` event fires before the emitter
	 * itself is destroyed, and a later call returns without re-emitting.
	 *
	 * @example
	 * ```ts
	 * import { Qualifier } from '@orkestrel/qualifier'
	 *
	 * const qualifier = new Qualifier()
	 * qualifier.destroy()
	 * qualifier.destroy() // idempotent
	 * ```
	 */
	destroy(): void {
		if (this.#destroyed) return
		if (this.#owned) this.#engine.destroy()
		this.#destroyed = true
		this.#emitter.emit('destroy')
		this.#emitter.destroy()
	}

	#qualify(subject: Subject, definition: QualificationDefinition): QualificationResult {
		assertSubject(subject)
		// Structure is checked even with `validate` off, once per definition, because the walk below
		// reads it, and a malformed definition is the caller's error, never a raw TypeError.
		if (!this.#shaped.has(definition)) {
			if (!isQualificationDefinition(definition)) {
				throw new QualifierError('DEFINITION', 'Qualification definition is malformed')
			}
			if (matchesFrozenTree(definition)) this.#shaped.add(definition)
		}
		const admission = this.#door.admit(subject, definition.shape)
		const admitted = admission.subject
		// A default could fill the reserved key, so the same rule holds for what the door admitted.
		if (admitted !== undefined) assertSubject(admitted)
		if (admitted === undefined) {
			return this.#finish(
				definition,
				[],
				[],
				[],
				[...admission.refusals],
				[...admission.faults],
				admission,
			)
		}
		const plan = this.#plan(definition)
		const base: Subject = { ...admitted }
		const emptyRoot: Subject | undefined =
			this.#owned && plan.readsRoot.some((reads, i) => i > 0 && reads)
				? { ...base, ...qualificationToRecord({}) }
				: undefined
		const active = new Map<string, QualificationProjection>()
		const findings: Finding[] = []
		const derivations: Derivation[] = []
		const trace: string[] = []
		const refusals: ReasonRefusal[] = []
		const faults: AuditFault[] = []
		const unread = new Map<string, readonly AuditFault[]>()
		let context: QualificationContext = {}
		let currentSubject: Subject = base

		for (let index = 0; index < definition.passes.length; index += 1) {
			this.#alive()
			const pass = definition.passes[index]
			if (pass === undefined) continue
			const evaluated = currentSubject
			// An injected engine answers through an interface, so its result is read once into a copy
			// this package owns, and everything after reads the copy. Deeply frozen owned engine
			// results come directly from immutable passes already validated in this package.
			const raw = this.#reason(evaluated, pass)
			const resolved = this.#owned
				? raw.reasoning === pass.reasoning
					? raw
					: undefined
				: cloneReasonResult(raw)

			if (resolved === undefined) {
				refusals.push({ cause: 'malformed', path: [pass.id] })
				break
			}
			const refused =
				this.#owned && plan.frozen && pass.reasoning !== 'symbolic'
					? resolved.refusals.length === 0
						? []
						: nestRefusals(resolved.refusals, pass.id)
					: collectPassRefusals(pass, resolved)
			if (refused.length > 0) refusals.push(...refused)
			const result =
				this.#trace || resolved.trace.length === 0
					? resolved
					: { ...resolved, trace: Object.freeze([]) }
			if (this.#trace && result.trace.length > 0) {
				trace.push(...result.trace.map((entry) => `${pass.id}: ${entry}`))
			}
			if (result.faults.length > 0) {
				const leaves = expandPassFaults(result.faults, unread)
				faults.push(...leaves)
				if (leaves.length > 0) unread.set(pass.id, leaves)
			}

			if (pass.reasoning === 'quantitative' && result.reasoning === 'quantitative') {
				const derivation = quantitativeResultToDerivation(pass.id, result)
				derivations.push(derivation)
				this.#emitter.emit('derive', derivation)
			}

			if (pass.reasoning === 'logical' && result.reasoning === 'logical') {
				const rulings = plan.rulings.get(pass.id) ?? []
				for (const ruling of rulings) {
					const finding = rulingToFinding(ruling, pass, result, evaluated)
					findings.push(finding)
					this.#emitter.emit('finding', finding)
				}
			}

			// An unread pass projects nothing and the run goes on, so a later restriction can still
			// outrank the referral it reads as. A refusal stops the run.
			if (refused.length > 0) break
			if (
				pass.reasoning === 'logical' &&
				findings.length > 0 &&
				deriveFindingEligibility(findings) === 'ineligible'
			) {
				break
			}
			if (index + 1 >= definition.passes.length) continue
			if (!this.#owned) {
				if (result.success) {
					context = mergeQualificationContext(
						context,
						pass.id,
						reasonResultToProjection(pass, result),
					)
				}
				currentSubject = { ...base, ...qualificationToRecord(context) }
				continue
			}
			const evicted = this.#evictExpired(active, definition.passes, plan.lastReaders, index)
			const projected = result.success && (plan.lastReaders[index] ?? -1) > index
			if (projected) active.set(pass.id, reasonResultToProjection(pass, result))
			if (active.size === 0) {
				currentSubject =
					plan.readsRoot[index + 1] === true && emptyRoot !== undefined ? emptyRoot : base
			} else if (evicted || projected) {
				currentSubject = { ...base, ...qualificationToRecord(Object.fromEntries(active)) }
			}
		}

		return this.#finish(
			definition,
			findings,
			derivations,
			trace,
			refusals,
			faults.length === 0 ? [] : filterUniqueFaults(faults),
			admission,
		)
	}

	#finish(
		definition: QualificationDefinition,
		findings: readonly Finding[],
		derivations: readonly Derivation[],
		trace: readonly string[],
		refusals: readonly ReasonRefusal[],
		faults: readonly AuditFault[],
		admission: SubjectAdmission,
	): QualificationResult {
		const success = refusals.length === 0 && faults.length === 0
		const qualification: QualificationResult = Object.freeze({
			id: definition.id,
			name: definition.name,
			eligibility: deriveFindingEligibility(findings, !success),
			scopes: Object.freeze(deriveScopeEligibilities(findings)),
			findings: Object.freeze(findings),
			derivations: Object.freeze(derivations),
			success,
			trace: Object.freeze(trace),
			refusals: Object.freeze(refusals),
			faults: Object.freeze(faults),
			repairs: Object.freeze([...admission.repairs]),
			defaulted: Object.freeze([...admission.defaulted]),
		})
		this.#emitter.emit('qualify', qualification)
		return qualification
	}

	#evictExpired(
		active: Map<string, QualificationProjection>,
		passes: readonly QualificationPass[],
		lastReaders: readonly number[],
		index: number,
	): boolean {
		let changed = false
		for (let prior = 0; prior < index; prior += 1) {
			if (lastReaders[prior] === index) {
				const priorPass = passes[prior]
				if (priorPass !== undefined && active.delete(priorPass.id)) changed = true
			}
		}
		return changed
	}

	#plan(definition: QualificationDefinition): {
		readonly frozen: boolean
		readonly rulings: ReadonlyMap<string, readonly Ruling[]>
		readonly lastReaders: readonly number[]
		readonly readsRoot: readonly boolean[]
	} {
		const cached = this.#plans.get(definition)
		if (cached !== undefined) return cached
		const frozen = matchesFrozenTree(definition)
		const compiled = this.#compile(definition, frozen)
		if (frozen) this.#plans.set(definition, compiled)
		return compiled
	}

	#compile(
		definition: QualificationDefinition,
		frozen: boolean,
	): {
		readonly frozen: boolean
		readonly rulings: ReadonlyMap<string, readonly Ruling[]>
		readonly lastReaders: readonly number[]
		readonly readsRoot: readonly boolean[]
	} {
		const rulings = new Map<string, Ruling[]>()
		for (const ruling of definition.rulings ?? []) {
			const group = rulings.get(ruling.pass)
			if (group === undefined) {
				rulings.set(ruling.pass, [ruling])
			} else {
				group.push(ruling)
			}
		}
		const lastReaders = definition.passes.map(() => -1)
		const readsRoot = definition.passes.map(() => false)
		for (const [index, pass] of definition.passes.entries()) {
			const reads = this.#passReads(pass, rulings.get(pass.id) ?? [])
			readsRoot[index] = reads.root
			for (let earlier = 0; earlier < index; earlier += 1) {
				const earlierPass = definition.passes[earlier]
				if (earlierPass === undefined) continue
				if (reads.root || reads.ids.has(earlierPass.id)) {
					lastReaders[earlier] = index
				}
			}
		}
		return { frozen, rulings, lastReaders, readsRoot }
	}

	#passReads(
		pass: QualificationPass,
		rulings: readonly Ruling[],
	): {
		readonly root: boolean
		readonly ids: ReadonlySet<string>
	} {
		const fields: FieldPath[] = []
		const tokens: string[] = []
		if (pass.reasoning === 'logical') {
			for (const rule of pass.rules) {
				if (rule.enabled === false) continue
				for (const expression of [...rule.premises, rule.conclusion]) {
					for (const atom of extractAtoms(expression)) fields.push(atom.check.field)
				}
			}
			for (const ruling of rulings) {
				for (const token of findMessageTokens(ruling.message ?? '')) tokens.push(token)
			}
		}
		if (pass.reasoning === 'quantitative') {
			for (const group of pass.groups) {
				for (const factor of group.factors) {
					if (factor.source.origin !== 'static') fields.push(factor.source.field)
					for (const check of factor.checks ?? []) fields.push(check.field)
				}
			}
		}
		if (pass.reasoning === 'symbolic') {
			const bound = new Set([
				...Object.keys(pass.variables),
				...pass.equations.map((equation) => equation.target),
			])
			for (const equation of pass.equations) {
				for (const variable of [
					...collectVariables(equation.left),
					...collectVariables(equation.right),
				]) {
					if (!bound.has(variable)) fields.push(variable)
				}
			}
		}
		const rootFields = fields.some(
			(field) =>
				field === QUALIFICATION_KEY ||
				(isArray(field) && field.length === 1 && field[0] === QUALIFICATION_KEY),
		)
		const rootTokens = tokens.some((token) => token === QUALIFICATION_KEY)
		const ids = new Set<string>()
		for (const field of fields) {
			if (isArray(field) && field.length >= 2 && field[0] === QUALIFICATION_KEY) {
				const target = field[1]
				if (target !== undefined) ids.add(target)
			}
		}
		const prefix = `${QUALIFICATION_KEY}.`
		for (const token of tokens) {
			if (!token.startsWith(prefix)) continue
			const rest = token.slice(prefix.length)
			const dot = rest.indexOf('.')
			const target = dot === -1 ? rest : rest.slice(0, dot)
			if (target.length > 0) ids.add(target)
		}
		return { root: rootFields || rootTokens || pass.shape !== undefined, ids }
	}

	#validatePass(pass: QualificationPass): ReasonValidationResult {
		try {
			return this.#engine.validate(pass)
		} catch (error) {
			throw mapEngineError(error, pass.id)
		}
	}

	#reason(subject: Subject, pass: QualificationPass): ReasonResult {
		try {
			return this.#engine.reason(subject, pass)
		} catch (error) {
			throw mapEngineError(error, pass.id)
		}
	}

	#alive(): void {
		if (this.#destroyed) {
			throw new QualifierError('DESTROYED', 'Qualifier has been destroyed')
		}
	}
}
