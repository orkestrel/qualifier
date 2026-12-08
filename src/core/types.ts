import type { AuditFault, ContractShape, FieldPath, JSONValue } from '@orkestrel/contract'
import type { EmitterErrorHandler, EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type {
	CheckResult,
	CheckState,
	Definition,
	ReasonInterface,
	ReasonRefusal,
	ReasonValidationResult,
	Subject,
} from '@orkestrel/reason'

/** Represents the eligibility outcome axis. */
export type Eligibility = 'eligible' | 'ineligible' | 'referral'

/** Represents an authored ruling's eligibility impact. */
export type QualificationEffect = 'restriction' | 'referral' | 'condition'

/** Represents one ordered reasoning pass across all supported reasonings. */
export type QualificationPass = Definition

/** Represents one pass's internal working projection. */
export type QualificationProjection = number | boolean | Readonly<Record<string, unknown>>

/** Represents the internal projection record stored under `QUALIFICATION_KEY`. */
export type QualificationContext = Readonly<Record<string, QualificationProjection>>

/** Carries the optional fields `createRuling` accepts. */
export interface RulingInput {
	readonly scope?: string
	readonly message?: string
}

/** Carries the optional fields `createQualificationDefinition` accepts. */
export interface QualificationInput {
	readonly description?: string
	readonly rulings?: readonly Ruling[]
	readonly metadata?: Readonly<Record<string, JSONValue>>
	readonly shape?: ContractShape
}

/** Represents an authored consequence for one rule in one logical pass. */
export interface Ruling {
	readonly id: string
	readonly pass: string
	readonly rule: string
	readonly effect: QualificationEffect
	readonly scope?: string
	readonly message?: string
}

/** Represents one slot of an authored message: the field its token names and the value read there. */
export interface MessageSlot {
	readonly field: FieldPath
	readonly actual: unknown
}

/**
 * Represents one resolved ruling.
 *
 * @remarks
 * `state` is the state of the ruling's rule, so only `met` applies the ruling's effect. A rule
 * left `unread` is no answer either way, and the pass it sits in reads `referral`. `message` is
 * the ruling's authored text split at its tokens, with no empty part, whatever the state.
 * `checks` is what the rule read, and is empty for a rule that never ran.
 */
export interface Finding {
	readonly id: string
	readonly pass: string
	readonly rule: string
	readonly effect: QualificationEffect
	readonly scope?: string
	readonly state: CheckState
	readonly message?: ReadonlyArray<string | MessageSlot>
	readonly checks: readonly CheckResult[]
}

/**
 * Represents one quantitative pass's audit result.
 *
 * @remarks
 * `success` is false exactly when `refusals` or `faults` holds an entry. `refusals` are the
 * engine's own, and one for each way its answer contradicts itself or fails and names nothing;
 * they carry no path of this package's, because `id` names the pass. `faults` are the engine's
 * own, a read of an unread pass's projection as it was read. `value` and `trace` are the engine's.
 */
export interface Derivation {
	readonly id: string
	readonly value: number
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
	readonly faults: readonly AuditFault[]
}

/**
 * Represents a pure authored qualification definition.
 *
 * @remarks
 * `shape` declares the subject, which then passes a door before any pass reads it. A pass
 * carries no shape of its own, because the subject it reads holds `qualification` too.
 */
export interface QualificationDefinition {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly passes: readonly QualificationPass[]
	readonly rulings?: readonly Ruling[]
	readonly metadata?: Readonly<Record<string, JSONValue>>
	readonly shape?: ContractShape
}

/** Carries optional overrides merged over a {@link QualificationDefinition}. */
export interface QualificationExtension {
	readonly id?: string
	readonly name?: string
	readonly description?: string
	readonly passes?: readonly QualificationPass[]
	readonly rulings?: readonly Ruling[]
	readonly metadata?: Readonly<Record<string, JSONValue>>
	readonly shape?: ContractShape
}

/**
 * Represents one subject's complete qualification outcome.
 *
 * @remarks
 * `success` is false exactly when `refusals` or `faults` holds an entry, and then `eligibility`
 * carries at least a `referral`. `faults` names each input the run could not read, with a read of
 * an unread pass's projection replaced by what that pass could not read. `refusals` says why else
 * the run refused: a pass's carry the pass id at the head of their `path`, and the door's carry no
 * path. `repairs` and `defaulted` report what the door changed.
 */
export interface QualificationResult {
	readonly id: string
	readonly name: string
	readonly eligibility: Eligibility
	readonly scopes: Readonly<Record<string, Eligibility>>
	readonly findings: readonly Finding[]
	readonly derivations: readonly Derivation[]
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
}

/** Represents a coded {@link QualifierError} programmer-error code. */
export type QualifierErrorCode = 'DEFINITION' | 'MISMATCH' | 'DESTROYED' | 'ENGINE'

/**
 * Represents the structured payload a {@link QualifierError} carries.
 *
 * @remarks
 * `pass` names the pass that was running when the engine threw. `definition` names the
 * qualification definition that failed semantic validation. `cause` is the original throw
 * an engine failure wrapped, and stays `unknown` because a thrown value can be anything.
 * Every member is absent rather than `undefined` when the throw does not carry it.
 */
export interface QualifierErrorContext {
	readonly pass?: string
	readonly definition?: string
	readonly cause?: unknown
}

/** Represents the push observation surface of a {@link QualifierInterface}. */
export type QualifierEventMap = {
	readonly derive: readonly [derivation: Derivation]
	readonly finding: readonly [finding: Finding]
	readonly qualify: readonly [result: QualificationResult]
	readonly destroy: readonly []
}

/**
 * Carries the options for `createQualifier` and the `Qualifier` constructor.
 *
 * @remarks
 * `engine` injects a reason engine that stays caller-owned and is never destroyed; an
 * absent `engine` makes the qualifier create and own one. `validate` runs semantic
 * validation before every qualification. Default: `true`. `trace` — if `true`, records
 * pass trace lines; if `false`, configures owned reasoners and leaves `QualificationResult.trace`
 * and `Derivation.trace` empty (`[]`). Default: `true`. `on` carries the initial emitter
 * hooks, and `error` handles a listener throw.
 */
export interface QualifierOptions {
	readonly engine?: ReasonInterface
	readonly validate?: boolean
	readonly trace?: boolean
	readonly on?: EmitterHooks<QualifierEventMap>
	readonly error?: EmitterErrorHandler
}

/** Owns or borrows one reason engine and returns eligibility. */
export interface QualifierInterface {
	/** Holds the typed observation surface carrying `derive`, `finding`, `qualify`, and `destroy`. */
	readonly emitter: EmitterInterface<QualifierEventMap>
	/**
	 * Qualifies one subject against one authored definition.
	 *
	 * @remarks
	 * Semantic validation runs first when the `validate` option is on, so an invalid
	 * definition throws before any pass runs. Passes run in authored order and the
	 * caller's `subject` is never mutated: the working projection under
	 * `QUALIFICATION_KEY` is built copy-on-write and discarded after the call.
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
	 * import { createQualificationDefinition, createQualifier, createRuling } from '@orkestrel/qualifier'
	 * import { createAtom, createLogicalDefinition, createRule } from '@orkestrel/reason'
	 *
	 * const gates = createLogicalDefinition('gates', 'Eligibility gates', [
	 *   createRule('licensed', [createAtom('licensed', 'equals', false)], createAtom('blocked', 'equals', true)),
	 * ])
	 * const definition = createQualificationDefinition('standard', 'Standard eligibility', [gates], {
	 *   rulings: [createRuling('license', 'gates', 'licensed', 'restriction')],
	 * })
	 *
	 * const qualifier = createQualifier()
	 * qualifier.qualify({ id: 'risk-1', licensed: false }, definition).eligibility // 'ineligible'
	 * qualifier.destroy()
	 * ```
	 */
	qualify(subject: Subject, definition: QualificationDefinition): QualificationResult
	/**
	 * Validates one authored definition semantically, without running it.
	 *
	 * @remarks
	 * Structural shape is `isQualificationDefinition`'s job. This checks the meaning:
	 * non-empty id and name, at least one valid and uniquely identified pass, valid and
	 * uniquely identified rulings, every ruling reference resolving to a logical pass and one
	 * of its rules, and no pass id shadowing `QUALIFICATION_KEY`. A logical pass carrying no
	 * ruling and a derivation no later pass reads are warnings rather than errors.
	 *
	 * @param definition - The authored qualification definition
	 * @returns A fresh validation result carrying `valid`, `errors`, and `warnings`
	 * @throws {@link QualifierError} `'DESTROYED'` after `destroy`
	 *
	 * @example
	 * ```ts
	 * import { createQualificationDefinition, createQualifier } from '@orkestrel/qualifier'
	 *
	 * const qualifier = createQualifier()
	 * qualifier.validate(createQualificationDefinition('empty', 'Empty', []))
	 * // { valid: false, errors: ['Definition must declare at least one pass'], warnings: [] }
	 * qualifier.destroy()
	 * ```
	 */
	validate(definition: QualificationDefinition): ReasonValidationResult
	/**
	 * Destroys this qualifier, idempotently.
	 *
	 * @remarks
	 * An owned engine is destroyed; an injected engine stays caller-owned and is left
	 * alone. The `destroy` event fires before the emitter itself is destroyed, and a
	 * later call returns without re-emitting.
	 *
	 * @example
	 * ```ts
	 * import { createQualifier } from '@orkestrel/qualifier'
	 *
	 * const qualifier = createQualifier()
	 * qualifier.destroy()
	 * qualifier.destroy() // idempotent
	 * ```
	 */
	destroy(): void
}
