import type { FieldPath } from '@orkestrel/contract'
import type {
	Finding,
	QualificationDefinition,
	QualificationEffect,
	QualificationPass,
	QualificationResult,
	QualifierInterface,
	QualifierOptions,
} from '@src/core'
import type {
	Comparison,
	DeductiveResult,
	Definition,
	Factor,
	LogicalDefinition,
	LogicalResult,
	QuantitativeDefinition,
	QuantitativeResult,
	ReasonEventMap,
	ReasonInterface,
	ReasonOptions,
	ReasonRefusalCause,
	ReasonResult,
	ReasonValidationResult,
	Subject,
	SymbolicResult,
} from '@orkestrel/reason'
import type { MatrixCase, MatrixSubject, RecorderInterface, StateScenario } from '@orkestrel/test'
import {
	createQualificationDefinition,
	createRuling,
	isQualificationDefinition,
	isQualifierError,
	QUALIFICATION_KEY,
} from '@src/core'
import {
	booleanShape,
	createContract,
	isArray,
	isObject,
	isRecord,
	isString,
	literalShape,
	numberShape,
	objectShape,
	optionalShape,
} from '@orkestrel/contract'
import { projectValue } from '@orkestrel/reason'
import {
	createQualificationDefinitionContract,
	createQualifier,
	qualificationResultContract,
	isQualificationResult,
	projectQualificationResult,
	rulingShape,
	messageSlotShape,
	findingShape,
	derivationShape,
	isRuling,
	isMessageSlot,
	isFinding,
	isDerivation,
	ELIGIBILITIES,
	QUALIFICATION_EFFECTS,
} from '@src/core'
import { Emitter } from '@orkestrel/emitter'
import { captureError, createRecorder } from '@orkestrel/test'
import {
	CHECK_STATES,
	collectVariables,
	createAtom,
	createCheck,
	createCompound,
	createDeductiveReasoner,
	createFactorGroup,
	createFieldFactor,
	createLogicalDefinition,
	createLogicalReasoner,
	createLookupFactor,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createRule,
	createStaticFactor,
	createSymbolicReasoner,
	createTransform,
	extractAtoms,
	isDeductiveDefinition,
	isLogicalDefinition,
	isQuantitativeDefinition,
	isSymbolicDefinition,
	Reason,
	REASON_REFUSAL_CAUSES,
} from '@orkestrel/reason'

/** Builds the standing guard/contract table from real qualification outcomes. */
export function buildQualifierContractCases() {
	const pass = createLogicalDefinition('gates', 'Gates', [
		createRule('ok', [createAtom('x', 'above', 0)], createAtom('ok', 'equals', true)),
	])
	const definition = createQualificationDefinition('d', 'D', [pass])
	const qualifier = createQualifier()
	const positive = qualifier.qualify({ x: 1 }, definition)
	qualifier.destroy()
	return {
		definitions: [
			{
				name: 'qualification definition',
				wire: createQualificationDefinitionContract(),
				guard: isQualificationDefinition,
				positive: definition,
			},
			{
				name: 'ruling',
				wire: createContract(rulingShape),
				guard: isRuling,
				positive: createRuling('r', 'p', 'rule', 'restriction'),
			},
		].map((row) => ({ ...row, direction: 'is implies guard', project: undefined, negative: {} })),
		results: [
			{
				name: 'qualification result',
				wire: qualificationResultContract,
				guard: isQualificationResult,
				project: projectQualificationResult,
				positive,
			},
		].map((row) => ({ ...row, direction: 'producer implies wire after projection', negative: {} })),
		members: [
			{
				name: 'message slot',
				wire: createContract(messageSlotShape),
				guard: isMessageSlot,
				positive: { field: ['x'], actual: NaN },
			},
			{
				name: 'finding',
				wire: createContract(findingShape),
				guard: isFinding,
				positive: buildFinding({
					id: 'f',
					pass: 'p',
					rule: 'r',
					effect: 'restriction',
					state: 'met',
					message: ['Reads ', { field: ['x'], actual: undefined }],
					checks: [{ check: createCheck('x', 'above', 1), state: 'unread', actual: NaN }],
				}),
			},
			{
				name: 'derivation',
				wire: createContract(derivationShape),
				guard: isDerivation,
				positive: {
					id: 'p',
					value: NaN,
					success: false,
					trace: [],
					refusals: [{ cause: 'value', factor: 'f', actual: NaN }],
					faults: [{ reason: 'missing', path: 'x', expected: 'number' }],
				},
			},
		].map((row) => ({
			...row,
			direction: 'producer implies wire after projection',
			project: projectValue,
			negative: { id: 0, field: 0 },
		})),
	}
}

/** Builds every ordering of a list, so a case can drive an order-independent helper with each. */
export function buildPermutations<T>(list: readonly T[]): readonly T[][] {
	if (list.length <= 1) return [[...list]]
	return Array.from({ length: list.length }, (_, index) => index).flatMap((index) => {
		const head = list[index]
		if (head === undefined) return []
		const rest = [...list.slice(0, index), ...list.slice(index + 1)]
		return buildPermutations(rest).map((tail) => [head, ...tail])
	})
}

/** Counts what a real engine is asked to validate. */
// Answers one canned value, whatever the engine is asked.
function answerWith(answer: unknown): unknown {
	return answer
}

class CountingReason extends Reason {
	readonly validations = createRecorder<[Definition]>()

	override validate(definition: Definition): ReasonValidationResult {
		this.validations.handler(definition)
		return super.validate(definition)
	}
}

class SubclassArray<T> extends Array<T> {}

/** Creates an `Array` subclass instance carrying `items` for definition cache tests. */
export function createSubclassArray<T>(items: readonly T[]): T[] {
	return [...items].reduce<T[]>((list, item) => {
		list.push(item)
		return list
	}, new SubclassArray<T>())
}

/** Freezes an object tree recursively for immutable definition cache tests. */
export function freezeTree<T>(value: T): T {
	if (!isObject(value) || Object.isFrozen(value)) return value
	Object.freeze(value)
	for (const key of Reflect.ownKeys(value)) {
		freezeTree(Reflect.get(value, key))
	}
	return value
}

class ObservedReason extends Reason {
	readonly validations = createRecorder<[Definition]>()
	readonly subjects = createRecorder<readonly [Subject, Definition]>()

	override validate(definition: Definition): ReasonValidationResult {
		this.validations.handler(definition)
		return super.validate(definition)
	}

	override reason(subjects: readonly Subject[], definition: Definition): readonly ReasonResult[]
	override reason(subject: Subject, definition: Definition): ReasonResult
	override reason(
		subject: Subject | readonly Subject[],
		definition: Definition,
	): ReasonResult | readonly ReasonResult[] {
		if (isArray(subject)) {
			for (const entry of subject) this.subjects.handler(entry, definition)
			return super.reason(subject, definition)
		}
		this.subjects.handler(subject, definition)
		return super.reason(subject, definition)
	}
}

/** Creates a real engine that records validation calls and the subjects passed to each pass. */
export function createObservedEngine(options: ReasonOptions): {
	readonly engine: ReasonInterface
	readonly subjects: RecorderInterface<readonly [Subject, Definition]>
	readonly validations: RecorderInterface<readonly [Definition]>
} {
	const engine = new ObservedReason(options)
	return { engine, subjects: engine.subjects, validations: engine.validations }
}

/** Creates a real engine that counts what it is asked to validate. */
export function createCountingReason(options: ReasonOptions) {
	return new CountingReason(options)
}

/** Creates a real engine whose `reason` answers one canned value, as a foreign engine might. */
export function createCannedEngine(answer: unknown) {
	return Object.assign(new Reason({ reasoners: [] }), {
		reason: answerWith.bind(undefined, answer),
	})
}

/**
 * Creates a view of an answer whose member reads one value the first time and another after, as an
 * untrusted engine's can.
 */
export function createShiftingAnswer<T extends object>(
	answer: T,
	member: keyof T,
	later: unknown,
): T {
	const reads = createRecorder<[]>()
	return new Proxy(answer, {
		get(target, key) {
			if (key !== member) return Reflect.get(target, key)
			reads.handler()
			return reads.count === 1 ? Reflect.get(target, key) : later
		},
	})
}

/** Creates a view of an answer that records the path of each read of it, at every depth. */
export function createCountedAnswer(
	answer: object,
	reads: RecorderInterface<readonly [path: string]>,
	path = '',
): object {
	return new Proxy(answer, {
		get(target, key) {
			const value: unknown = Reflect.get(target, key)
			const place = `${path}.${String(key)}`
			reads.handler(place)
			return isObject(value) ? createCountedAnswer(value, reads, place) : value
		},
	})
}

/** Builds one `Finding` from the members a case cares about, defaulting the rest. */
export function buildFinding(
	overrides: Partial<Finding> & Pick<Finding, 'id' | 'pass' | 'rule' | 'effect' | 'state'>,
): Finding {
	return {
		checks: [],
		...overrides,
	}
}

/** Builds a settled logical answer whose rule `a` is unmet, with the members a case gives. */
export function buildLogicalAnswer(overrides: Partial<LogicalResult> = {}): LogicalResult {
	return {
		reasoning: 'logical',
		conclusion: 'unmet',
		rules: [{ id: 'a', state: 'unmet', premises: ['unmet'], checks: [] }],
		count: 0,
		success: true,
		trace: [],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
		...overrides,
	}
}

/** Builds a settled quantitative answer of 1, with the members a case gives. */
export function buildQuantitativeAnswer(
	overrides: Partial<QuantitativeResult> = {},
): QuantitativeResult {
	return {
		reasoning: 'quantitative',
		value: 1,
		groups: [],
		count: 0,
		success: true,
		trace: [],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
		...overrides,
	}
}

/** Builds a settled symbolic answer, with the members a case gives. */
export function buildSymbolicAnswer(overrides: Partial<SymbolicResult> = {}): SymbolicResult {
	return {
		reasoning: 'symbolic',
		solutions: { x: 1 },
		bindings: {},
		success: true,
		trace: [],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
		...overrides,
	}
}

/** Builds a settled deductive answer, with the members a case gives. */
export function buildDeductiveAnswer(overrides: Partial<DeductiveResult> = {}): DeductiveResult {
	return {
		reasoning: 'deductive',
		derived: [],
		success: true,
		trace: [],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
		...overrides,
	}
}

/** Builds a cyclic record for adversarial guard tests. */
export function buildCyclicRecord(): Record<string, unknown> {
	const record: Record<string, unknown> = { id: 'cycle' }
	record.self = record
	return record
}

/** Builds a deeply nested record for adversarial guard tests. */
export function buildDeepRecord(depth: number): Record<string, unknown> {
	return Array.from({ length: Math.max(0, Math.ceil(depth)) }).reduce<Record<string, unknown>>(
		(current) => ({ nested: current }),
		{ value: 'leaf' },
	)
}

/** Builds a null-prototype record carrying an own `__proto__` key for guard tests. */
export function buildHostileRecord(): Record<string, unknown> {
	const record: Record<string, unknown> = Object.assign(Object.create(null), { id: 'hostile' })
	// An object-literal `__proto__:` key sets the prototype instead of creating an own key, so this
	// record needs `defineProperty` to carry a genuine own `__proto__` entry.
	Object.defineProperty(record, '__proto__', {
		value: { polluted: true },
		enumerable: true,
		writable: true,
		configurable: true,
	})
	return record
}

/** Builds a licensed-gate logical pass with an unscoped restriction ruling. */
export function buildGatesDefinition(): QualificationDefinition {
	const gates = createLogicalDefinition('gates', 'Eligibility gates', [
		createRule(
			'licensed',
			[createAtom('licensed', 'equals', false)],
			createAtom('blocked', 'equals', true),
		),
	])
	return createQualificationDefinition('standard', 'Standard eligibility', [gates], {
		rulings: [
			createRuling('license', 'gates', 'licensed', 'restriction', {
				message: 'A license is required',
			}),
		],
	})
}

/** Builds a coastal referral ruling with seat-count message interpolation. */
export function buildReferralDefinition(): QualificationDefinition {
	const gates = createLogicalDefinition('gates', 'Coastal gates', [
		createRule(
			'coastal',
			[createAtom('coastal', 'equals', true)],
			createAtom('flagged', 'equals', true),
		),
	])
	return createQualificationDefinition('referral', 'Referral program', [gates], {
		rulings: [
			createRuling('flag-coastal', 'gates', 'coastal', 'referral', {
				message: 'Coastal surcharge on {{seats}} seats',
			}),
		],
	})
}

/** Builds quantitative cap and excess passes followed by a logical TIV gate. */
export function buildCapExcessGatesDefinition(): QualificationDefinition {
	const cap = createQuantitativeDefinition('cap', 'TIV cap', [
		createFactorGroup('limit', 'sum', [createStaticFactor('base', 1_010_000)]),
	])
	const excess = createQuantitativeDefinition('excess', 'TIV excess', [
		createFactorGroup('excess', 'sum', [
			createFieldFactor('total', 'total'),
			createFieldFactor('cap', ['qualification', 'cap'], {
				transforms: [createTransform('multiply', -1)],
			}),
		]),
	])
	const gates = createLogicalDefinition('gates', 'Eligibility gates', [
		createRule(
			'tiv',
			[createAtom(['qualification', 'excess'], 'above', 0)],
			createAtom('blocked', 'equals', true),
		),
	])
	return createQualificationDefinition('property', 'Property eligibility', [cap, excess, gates], {
		rulings: [
			createRuling('tiv', 'gates', 'tiv', 'restriction', {
				message: 'Cap is {{qualification.cap}}',
			}),
		],
	})
}

/** Builds a scoped wind restriction leaving global eligibility eligible. */
export function buildScopedWindDefinition(): QualificationDefinition {
	const wind = createLogicalDefinition('wind', 'Wind eligibility', [
		createRule('coastal', [createAtom('distance', 'to', 2)], createAtom('blocked', 'equals', true)),
	])
	return createQualificationDefinition('property', 'Property eligibility', [wind], {
		rulings: [
			createRuling('coastal', 'wind', 'coastal', 'restriction', {
				scope: 'wind',
				message: 'Wind coverage is unavailable within two miles of saltwater',
			}),
		],
	})
}

/** Builds a scoped condition ruling that keeps the scope eligible. */
export function buildConditionDefinition(): QualificationDefinition {
	const gates = createLogicalDefinition('gates', 'Eligibility gates', [
		createRule(
			'vacant',
			[createAtom('vacant', 'equals', true)],
			createAtom('noted', 'equals', true),
		),
	])
	return createQualificationDefinition('property', 'Property eligibility', [gates], {
		rulings: [
			createRuling('vacant', 'gates', 'vacant', 'condition', {
				scope: 'exWind',
				message: 'Vacancy terms apply',
			}),
		],
	})
}

/** Builds a multi-pass definition proving evidence snapshots for cross-pass and same-pass premises. */
export function buildEvidenceSnapshotDefinition(): QualificationDefinition {
	const p1 = createQuantitativeDefinition('p1', 'Pass 1', [
		createFactorGroup('value', 'sum', [createStaticFactor('base', 42)]),
	])
	const p2 = createLogicalDefinition('p2', 'Pass 2', [
		createRule(
			'r1',
			[createAtom(['qualification', 'p1'], 'equals', 42)],
			createAtom('ready', 'equals', true),
		),
		createRule(
			'r2',
			[createAtom(['qualification', 'p2', 'ready'], 'equals', true)],
			createAtom('blocked', 'equals', true),
		),
	])
	return createQualificationDefinition('snapshot', 'Snapshot', [p1, p2], {
		rulings: [
			createRuling('r1-finding', 'p2', 'r1', 'condition'),
			createRuling('r2-finding', 'p2', 'r2', 'condition'),
		],
	})
}

/** Builds a logical `gates` pass with a continuing condition ruling, followed by a quantitative `after` pass. */
export function buildContinuingLogicalDefinition(): QualificationDefinition {
	const gates = createLogicalDefinition('gates', 'Gates', [
		createRule('flag', [createAtom('flag', 'equals', true)], createAtom('noted', 'equals', true)),
	])
	const after = createQuantitativeDefinition('after', 'After', [
		createFactorGroup('total', 'sum', [createStaticFactor('base', 1)]),
	])
	return createQualificationDefinition('continuing', 'Continuing', [gates, after], {
		rulings: [createRuling('note', 'gates', 'flag', 'condition')],
	})
}

/** Builds a logical `gates` pass whose rule reads the dotted string key `qualification.cap`. */
export function buildDottedFieldDefinition(): QualificationDefinition {
	const cap = createQuantitativeDefinition('cap', 'Cap', [
		createFactorGroup('limit', 'sum', [createFieldFactor('total', 'total')]),
	])
	const gates = createLogicalDefinition('gates', 'Gates', [
		createRule(
			'cap-check',
			[createAtom('qualification.cap', 'above', 50)],
			createAtom('blocked', 'equals', true),
		),
	])
	return createQualificationDefinition('property', 'Property', [cap, gates])
}

/** Builds a `cap` pass, then a gate reading each value its rulings' messages read, and an absent field. */
export function buildMessageDefinition(): QualificationDefinition {
	const cap = createQuantitativeDefinition('cap', 'Cap', [
		createFactorGroup('limit', 'sum', [createStaticFactor('base', 500_000)]),
	])
	const gates = createLogicalDefinition('gates', 'Gates', [
		createRule(
			'reads',
			[
				createAtom('age', 'from', 18),
				createAtom(['home', 'city'], 'equals', 'Austin'),
				createAtom(['qualification', 'cap'], 'above', 1),
			],
			createAtom('flagged', 'equals', true),
		),
		createRule('minor', [createAtom('age', 'below', 18)], createAtom('blocked', 'equals', true)),
	])
	return createQualificationDefinition('message', 'Message', [cap, gates], {
		rulings: [
			createRuling('reads', 'gates', 'reads', 'referral', {
				message: 'Age {{ age }}, {{home.city}}: {{qualification.cap}}{{gone}}{{age}}.',
			}),
			createRuling('minor', 'gates', 'minor', 'restriction', { message: '{{age}} is a minor' }),
		],
		shape: objectShape({
			age: numberShape(),
			home: objectShape({ city: literalShape(['Austin', 'Dallas']) }),
			gone: optionalShape(booleanShape()),
		}),
	})
}

/** Represents the operational failure every pass of the failing engine reports. */
export const FAILING_RESULT: QuantitativeResult = {
	reasoning: 'quantitative',
	value: 0,
	groups: [],
	count: 0,
	success: false,
	trace: ['engine trace'],
	refusals: [{ cause: 'definition', group: 'limit' }],
	faults: [],
	repairs: [],
	defaulted: [],
}

/** Answers every subject with {@link FAILING_RESULT}, one result per subject reasoned. */
export function reasonFailing(
	subjects: readonly Subject[],
	definition: Definition,
): readonly ReasonResult[]
export function reasonFailing(subject: Subject, definition: Definition): ReasonResult
export function reasonFailing(
	subject: Subject | readonly Subject[],
	_definition: Definition,
): ReasonResult | readonly ReasonResult[] {
	if (Array.isArray(subject)) return subject.map(() => FAILING_RESULT)
	return FAILING_RESULT
}

/** Builds an injected reason engine whose every pass fails operationally with a fixed trace and refusal. */
export function createFailingEngine(): ReasonInterface {
	return {
		emitter: new Emitter<ReasonEventMap>(),
		reason: reasonFailing,
		register: () => {},
		reasoner: () => undefined,
		reasoners: () => [],
		supports: () => true,
		validate: () => ({ valid: true, errors: [], warnings: [] }),
		destroy: () => {},
	}
}

/** Matches one `{{path}}` interpolation placeholder in a ruling message. */
export const PLACEHOLDER = /\{\{([^{}]+)\}\}/g

/** Defines the nesting depth `tests/src/core/validators.test.ts` drives the guards with. */
export const GUARD_DEPTH = 200

/** Checks whether an export takes no argument, so this proof can call it and classify what it returns. */
export function isBuilder(value: unknown): value is () => unknown {
	return typeof value === 'function' && value.length === 0
}

/** Collects every export of `tests/setup.ts` that builds a qualification definition, keyed by its name. */
export function collectDefinitionBuilders(
	exports: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, () => unknown> {
	const builders = new Map<string, () => unknown>()
	for (const [name, value] of Object.entries(exports)) {
		if (!isBuilder(value)) continue
		if (isQualificationDefinition(value())) builders.set(name, value)
	}
	return builders
}

/** Calls a collected builder and refuse anything that stopped being a qualification definition. */
export function buildDefinition(name: string, builder: () => unknown): QualificationDefinition {
	const built = builder()
	if (!isQualificationDefinition(built)) {
		throw new Error(`${name} no longer builds a qualification definition`)
	}
	return built
}

/** Walks a record's `nested` links and return each level from the record down to its leaf. */
export function collectNesting(record: unknown): readonly unknown[] {
	return isObject(record) && 'nested' in record
		? [record, ...collectNesting(record.nested)]
		: [record]
}

/** Collects every field path a pass reads, from its atoms' checks and its factors' field sources. */
export function collectPassFields(pass: QualificationPass): readonly FieldPath[] {
	if (isLogicalDefinition(pass)) {
		return pass.rules.flatMap((entry) =>
			[...entry.premises, entry.conclusion].flatMap((expression) =>
				extractAtoms(expression).map((leaf) => leaf.check.field),
			),
		)
	}
	if (isQuantitativeDefinition(pass)) {
		return pass.groups.flatMap((group) =>
			group.factors.flatMap((factor) =>
				factor.source.origin === 'field' ? [factor.source.field] : [],
			),
		)
	}
	if (isSymbolicDefinition(pass)) {
		return pass.equations.flatMap((equation) => [
			...collectVariables(equation.left),
			...collectVariables(equation.right),
		])
	}
	if (isDeductiveDefinition(pass)) return []
	return []
}

/** Collects every path a definition's ruling messages interpolate. */
export function collectPlaceholders(definition: QualificationDefinition): readonly string[] {
	const paths: string[] = []
	for (const ruling of definition.rulings ?? []) {
		for (const match of (ruling.message ?? '').matchAll(PLACEHOLDER)) {
			const path = match[1]
			if (path !== undefined) paths.push(path)
		}
	}
	return paths
}

/** Reports each ruling naming a logical rule its own definition does not declare. */
export function inspectRulingTargets(definition: QualificationDefinition): readonly string[] {
	const problems: string[] = []
	for (const ruling of definition.rulings ?? []) {
		const pass = definition.passes.find((candidate) => candidate.id === ruling.pass)
		if (pass === undefined) {
			problems.push(`ruling ${ruling.id} names absent pass ${ruling.pass}`)
			continue
		}
		if (!isLogicalDefinition(pass)) {
			problems.push(`ruling ${ruling.id} names non-logical pass ${ruling.pass}`)
			continue
		}
		if (!pass.rules.some((entry) => entry.id === ruling.rule)) {
			problems.push(`ruling ${ruling.id} names absent rule ${ruling.rule} in pass ${ruling.pass}`)
		}
	}
	return problems
}

/** Reports each qualification-namespace read naming a pass the definition declares no earlier. */
export function inspectPassReads(definition: QualificationDefinition): readonly string[] {
	const problems: string[] = []
	definition.passes.forEach((pass, index) => {
		const earlier = definition.passes.slice(0, index).map((entry) => entry.id)
		for (const field of collectPassFields(pass)) {
			if (typeof field === 'string' || field[0] !== QUALIFICATION_KEY) continue
			const target = field[1]
			if (target === undefined) {
				problems.push(`pass ${pass.id} reads the bare qualification namespace`)
				continue
			}
			if (target === pass.id || earlier.includes(target)) continue
			problems.push(`pass ${pass.id} reads pass ${target} before it is declared`)
		}
	})
	return problems
}

/** Reports each qualification-rooted message placeholder naming a pass the definition lacks. */
export function inspectPlaceholderTargets(definition: QualificationDefinition): readonly string[] {
	const declared = definition.passes.map((pass) => pass.id)
	const problems: string[] = []
	for (const path of collectPlaceholders(definition)) {
		const [head, target] = path.split('.')
		if (head !== QUALIFICATION_KEY) continue
		if (target === undefined || !declared.includes(target)) {
			problems.push(`placeholder ${path} names no declared pass`)
		}
	}
	return problems
}

/** Reports each way one builder failed to return an equal but unshared definition per call. */
export function inspectFreshness(name: string, builder: () => unknown): readonly string[] {
	const first = buildDefinition(name, builder)
	const second = buildDefinition(name, builder)
	const problems: string[] = []
	if (first === second) problems.push('returns one shared definition to every caller')
	if (first.passes === second.passes)
		problems.push('returns one shared passes array to every caller')
	// Serializing compares the values without vitest's own structural walk.
	if (JSON.stringify(first) !== JSON.stringify(second))
		problems.push('builds a differing definition')
	return problems
}

/** Counts the qualification-namespace field reads a definition's passes make. */
export function countQualificationReads(definition: QualificationDefinition): number {
	return Iterator.from(definition.passes).reduce(
		(total, pass) =>
			total +
			collectPassFields(pass).filter(
				(field) => typeof field !== 'string' && field[0] === QUALIFICATION_KEY,
			).length,
		0,
	)
}

/** Counts the qualification-rooted placeholders a definition's ruling messages interpolate. */
export function countQualificationPlaceholders(definition: QualificationDefinition): number {
	return collectPlaceholders(definition).filter((path) => path.startsWith(`${QUALIFICATION_KEY}.`))
		.length
}

/** Counts the rulings a definition authors. */
export function countRulings(definition: QualificationDefinition): number {
	return (definition.rulings ?? []).length
}

/** Runs one inspection over every collected fixture, keyed by builder name so a failure names it. */
export function reportFixtures(
	fixtures: ReadonlyMap<string, () => unknown>,
	inspect: (name: string, builder: () => unknown) => readonly string[],
): Readonly<Record<string, readonly string[]>> {
	const report: Record<string, readonly string[]> = {}
	for (const [name, builder] of fixtures) report[name] = inspect(name, builder)
	return report
}

/** Builds the clean report every fixture inspection must produce. */
export function buildCleanReport(
	fixtures: ReadonlyMap<string, () => unknown>,
): Readonly<Record<string, readonly string[]>> {
	const clean: Record<string, readonly string[]> = {}
	for (const name of fixtures.keys()) clean[name] = []
	return clean
}

/** Totals one count over every collected fixture, so an empty population reddens its case. */
export function countFixtures(
	fixtures: ReadonlyMap<string, () => unknown>,
	count: (definition: QualificationDefinition) => number,
): number {
	return Iterator.from(fixtures).reduce(
		(total, [name, builder]) => total + count(buildDefinition(name, builder)),
		0,
	)
}

/** Lists keys excluded from qualification results. */
export const FORBIDDEN_RESULT_KEYS: readonly string[] = [
	'amount',
	'authority',
	'aggregate',
	'outcome',
	'worksheet',
	'total',
	'notice',
	'status',
	'disposition',
]

/** Visits every result key with the caller's absence assertion. */
export function expectNoForbiddenKeys(
	value: unknown,
	assert: (actual: boolean, message: string) => void,
	path = 'result',
): void {
	if (value === null || typeof value !== 'object') return
	for (const key of FORBIDDEN_RESULT_KEYS) {
		assert(Object.hasOwn(value, key), `${path}.${key}`)
	}
	if (Array.isArray(value)) {
		for (const [index, entry] of value.entries()) {
			expectNoForbiddenKeys(entry, assert, `${path}[${index}]`)
		}
		return
	}
	for (const [key, entry] of Object.entries(value)) {
		expectNoForbiddenKeys(entry, assert, `${path}.${key}`)
	}
}

/** Represents one qualification beside what it read. */
export interface QualifiedRun {
	readonly definition: QualificationDefinition
	readonly subject: Subject
	readonly result: QualificationResult
	/** Holds the message of the error the run was made to throw. */
	readonly thrown?: string
}

/**
 * Requires a verdict's `success` to be false exactly when it refuses or faults, so every result and
 * derivation a run gives proves it.
 *
 * @param result - The result, or one derivation of it
 * @returns The same value
 */
export function requireVerdict<
	T extends Pick<QualificationResult, 'faults' | 'refusals' | 'success'>,
>(result: T): T {
	const clean = result.refusals.length === 0 && result.faults.length === 0
	if (result.success === clean) return result
	throw new Error(
		`success is ${String(result.success)} beside ${result.refusals.length} refusals and ${result.faults.length} faults`,
	)
}

/** Qualifies one subject with no validation, the engine's own included, and keeps what the run read. */
export function runQualification(
	subject: Subject,
	definition: QualificationDefinition,
	options: QualifierOptions = {},
	thrown?: string,
): QualifiedRun {
	const engine = createReason({
		reasoners: [
			createQuantitativeReasoner(),
			createLogicalReasoner(),
			createSymbolicReasoner(),
			createDeductiveReasoner(),
		],
		bail: false,
		validate: false,
	})
	const qualifier = createQualifier({ engine, validate: false, ...options })
	const result = requireVerdict(qualifier.qualify(subject, definition))
	for (const derivation of result.derivations) requireVerdict(derivation)
	qualifier.destroy()
	return { definition, subject, result, ...(thrown === undefined ? {} : { thrown }) }
}

/** Creates a definition of one pass, with a ruling that reads two fields on each rule it holds. */
export function createPassDefinition(pass: QualificationPass): QualificationDefinition {
	const rules = pass.reasoning === 'logical' ? pass.rules : []
	return createQualificationDefinition('owned', 'Owned run', [pass], {
		rulings: rules.map((rule) =>
			createRuling(`${rule.id}-ruling`, pass.id, rule.id, 'referral', {
				message: 'Read {{age}} of {{ home.city }}',
			}),
		),
	})
}

/** Creates a quantitative pass of one group holding one factor. */
export function createFactorPass(factor: Factor): QuantitativeDefinition {
	return createQuantitativeDefinition('score', 'Score', [
		createFactorGroup('drivers', 'sum', [factor]),
	])
}

/** Creates a logical pass whose `adult` rule reads `age` and whose `ok` rule reads `adult`. */
export function createAdultPass(operator: Comparison, value: unknown, depth = 10) {
	return createLogicalDefinition(
		'tier',
		'Tier',
		[
			createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			createRule('ok', [createAtom('adult', operator, value)], createAtom('ok', 'equals', true)),
		],
		{ depth },
	)
}

/** Creates a logical pass of one rule `a`, which reads `x`. */
export function createRulePass(): LogicalDefinition {
	return createLogicalDefinition('gates', 'Gates', [
		createRule('a', [createAtom('x', 'equals', 1)], createAtom('ok', 'equals', true)),
	])
}

/** Runs one logical pass through an engine that answers it with one refusal and no more. */
export function runForeignRefusal(cause: ReasonRefusalCause): QualifiedRun {
	const refusal = { cause, rule: 'a', field: 'x', operator: 'equals', actual: 1 }
	const answer = buildLogicalAnswer({ success: false, rules: [], refusals: [refusal] })
	return runQualification({ x: 1 }, createPassDefinition(createRulePass()), {
		engine: createCannedEngine(answer),
	})
}

/** Holds a run no pass refuses, with repairs, defaults, findings, derivations, and scopes among them. */
export const PASSED_QUALIFICATIONS: ReadonlyArray<() => QualifiedRun> = Object.freeze([
	() => runQualification({ id: 'risk', licensed: false }, buildGatesDefinition()),
	() => runQualification({ id: 'risk', coastal: true, seats: 10 }, buildReferralDefinition()),
	() => runQualification({ id: 'risk', total: 1_250_000 }, buildCapExcessGatesDefinition()),
	() => runQualification({ id: 'risk', distance: 1 }, buildScopedWindDefinition()),
	() => runQualification({ age: '30', home: { city: 'Austin' } }, buildMessageDefinition()),
])

/** Holds a run that reads an input it cannot, at the door and in a pass. */
export const FAULTED_QUALIFICATIONS: ReadonlyArray<() => QualifiedRun> = Object.freeze([
	() => runQualification({ home: { city: 'Austin' } }, buildMessageDefinition()),
	() => runQualification({ id: 'risk' }, buildReferralDefinition()),
	() => runQualification({ id: 'risk' }, buildCapExcessGatesDefinition()),
])

/** Holds a run that refuses for each cause, through a real engine wherever one can give it. */
export const REFUSED_QUALIFICATIONS: Readonly<Record<ReasonRefusalCause, () => QualifiedRun>> =
	Object.freeze({
		definition: () =>
			runQualification(
				{},
				createPassDefinition(
					createQuantitativeDefinition('score', 'Score', [createFactorGroup('drivers', 'sum', [])]),
				),
			),
		required: () =>
			runQualification(
				{ age: 10 },
				createPassDefinition(
					createFactorPass(
						createStaticFactor('flat', 1, {
							required: true,
							checks: [createCheck('age', 'from', 18)],
						}),
					),
				),
			),
		source: () =>
			runQualification(
				{ state: 'NY' },
				createPassDefinition(createFactorPass(createLookupFactor('state', 'state', { CA: 5 }))),
			),
		value: () =>
			runQualification(
				{},
				createPassDefinition(
					createFactorPass(
						createStaticFactor('flat', 1, { transforms: [createTransform('divide', 0)] }),
					),
				),
			),
		// A definition naming an unknown operator throws before a pass runs.
		operator: () => runForeignRefusal('operator'),
		supplied: () =>
			runQualification(
				{ age: 30, adult: true },
				createPassDefinition(createAdultPass('equals', true)),
			),
		conflict: () =>
			runQualification(
				{ flag: true },
				createPassDefinition(
					createLogicalDefinition('tier', 'Tier', [
						createRule(
							'low',
							[createAtom('flag', 'equals', true)],
							createAtom('tier', 'equals', 'a'),
						),
						createRule(
							'top',
							[createAtom('flag', 'equals', true)],
							createAtom('tier', 'equals', 'b'),
						),
					]),
				),
			),
		order: () =>
			runQualification(
				{},
				createPassDefinition(
					createLogicalDefinition('tier', 'Tier', [
						createRule(
							'self',
							[createCompound('not', [createAtom('a', 'equals', true)])],
							createAtom('a', 'equals', true),
						),
					]),
				),
			),
		comparison: () =>
			runQualification({ age: 10 }, createPassDefinition(createAdultPass('above', 5))),
		depth: () =>
			runQualification({ age: 30 }, createPassDefinition(createAdultPass('equals', true, 1))),
		// A symbolic reasoner's, which no pass reaches.
		unsolved: () => runForeignRefusal('unsolved'),
		thrown: () =>
			runQualification(
				{ age: 30 },
				createPassDefinition(createAdultPass('equals', true)),
				{
					engine: createReason({
						bail: false,
						reasoners: [
							createLogicalReasoner({
								evaluator: {
									id: 'throwing',
									evaluate: () => {
										throw new Error('evaluator read failed')
									},
									batch: () => [],
								},
							}),
						],
					}),
				},
				'evaluator read failed',
			),
		malformed: () =>
			runQualification(
				{ age: 30 },
				createPassDefinition(
					createFactorPass(
						createStaticFactor('flat', 1, { checks: [createCheck('age', 'from', 18)] }),
					),
				),
				{
					engine: createReason({
						bail: false,
						reasoners: [
							createQuantitativeReasoner({
								evaluator: {
									id: 'short',
									evaluate: (check) => ({ check, state: 'met', actual: undefined }),
									batch: () => [],
								},
							}),
						],
					}),
				},
			),
		// A read of a run's own projection, which a package composing qualifications gives.
		unread: () => runForeignRefusal('unread'),
		silent: () =>
			runQualification({ x: 1 }, createPassDefinition(createRulePass()), {
				engine: createCannedEngine(buildLogicalAnswer({ success: false, rules: [] })),
			}),
	})

/** Collects every string a value holds, the keys of its records included when asked. */
export function collectTexts(
	value: unknown,
	keyed: boolean,
	omitted: readonly string[] = [],
): readonly string[] {
	if (isString(value)) return [value]
	if (isArray<unknown>(value)) {
		return value.flatMap((entry) => collectTexts(entry, keyed, omitted))
	}
	if (!isRecord(value)) return []
	return Object.entries(value).flatMap(([key, entry]) =>
		omitted.includes(key) ? [] : [...(keyed ? [key] : []), ...collectTexts(entry, keyed, omitted)],
	)
}

/**
 * Scans a qualification for a text nothing it read holds.
 *
 * @remarks
 * `trace`, `faults`, and `repairs` are left out, because the first is narration and the others are
 * `contract`'s own entries. A finding's message must rebuild its ruling's authored text. Any other
 * text must sit in the definition, the subject, a message token's path, a closed vocabulary, or the
 * message of the error the run was made to throw.
 *
 * @param run - The run
 * @returns The texts nothing holds
 */
export function scanOwnedTexts(run: QualifiedRun): readonly string[] {
	const { definition, result } = run
	const rulings = definition.rulings ?? []
	const held = new Set([
		...collectTexts(definition, true),
		...collectTexts(run.subject, true),
		...collectPlaceholders(definition).flatMap((path) => path.trim().split('.')),
		...ELIGIBILITIES,
		...QUALIFICATION_EFFECTS,
		...CHECK_STATES,
		...REASON_REFUSAL_CAUSES,
		...(run.thrown === undefined ? [] : [run.thrown]),
	])
	const slots = result.findings.flatMap((finding) =>
		(finding.message ?? []).filter((part) => !isString(part)),
	)
	const rebuilt = result.findings.flatMap((finding) => {
		const authored = rulings
			.find((ruling) => ruling.id === finding.id)
			?.message?.replace(PLACEHOLDER, (_token, path: string) => `{{${path.trim()}}}`)
		const text = finding.message
			?.map((part) => (isString(part) ? part : `{{${collectTexts(part.field, false).join('.')}}}`))
			.join('')
		return text === undefined || text === authored ? [] : [text]
	})
	const texts = [
		...collectTexts(result, false, ['trace', 'faults', 'repairs', 'message']),
		// A refusal's `message` is text, and a finding's is its parts.
		...collectTexts(
			result.refusals.map((refusal) => refusal.message),
			false,
		),
		...collectTexts(
			result.derivations.flatMap(({ refusals }) => refusals.map((refusal) => refusal.message)),
			false,
		),
		...collectTexts(slots, false),
		...Object.keys(result.scopes),
	]
	return [...rebuilt, ...texts.filter((text) => !held.has(text))]
}

/** Checks whether a field names the expected path. */
export function matchesFieldPath(
	field: string | readonly string[] | undefined,
	expected: readonly string[],
): boolean {
	if (field === undefined) return false
	if (Array.isArray(field)) {
		return (
			field.length === expected.length && field.every((part, index) => part === expected[index])
		)
	}
	return field === expected.join('.')
}

/** Lists the door admission values modeled by the eligibility matrix. */
export const ELIGIBILITY_DOOR_VALUES = ['admitted', 'refused'] as const

/** Lists the pass status values modeled by the eligibility matrix. */
export const ELIGIBILITY_PASS_STATUSES = ['settled', 'faulted', 'refused'] as const

/** Lists the ruling scope classifications modeled by the eligibility matrix. */
export const ELIGIBILITY_RULING_SCOPES = ['global', 'scoped', 'absent'] as const

/** Lists the rule states modeled by the eligibility matrix. */
export const ELIGIBILITY_RULE_STATES = ['met', 'unmet', 'unread', 'absent'] as const

/** Lists the ruling effects (plus `absent`) modeled by the eligibility matrix. */
export const ELIGIBILITY_RULING_EFFECTS = [...QUALIFICATION_EFFECTS, 'absent'] as const

/** Lists the lifecycle states of a `Qualifier` instance. */
export const QUALIFIER_LIFECYCLE_STATES = ['active', 'destroyed'] as const

/** Lists the lifecycle events (methods) of a `Qualifier` instance. */
export const QUALIFIER_LIFECYCLE_EVENTS = ['qualify', 'validate', 'destroy'] as const

/** Lists the call outcomes of the `Qualifier` lifecycle matrix. */
export const QUALIFIER_LIFECYCLE_OUTCOMES = [
	'result',
	'validation',
	'destroyed',
	'refused',
] as const

/** Represents one `Qualifier` lifecycle state. */
export type QualifierLifecycleState = (typeof QUALIFIER_LIFECYCLE_STATES)[number]

/** Represents one `Qualifier` lifecycle event. */
export type QualifierLifecycleEvent = (typeof QUALIFIER_LIFECYCLE_EVENTS)[number]

/** Carries the live entity and recorded outcomes for a lifecycle state scenario. */
export interface QualifierLifecycleContext {
	readonly qualifier: QualifierInterface
	readonly definition: QualificationDefinition
	readonly destroyed: RecorderInterface<readonly []>
	readonly outcomes: string[]
}

interface EligibilityCaseSpec {
	readonly label: string
	readonly subject: MatrixSubject
	readonly run: () => QualificationResult
}

function buildEligibilityProbePass(): QuantitativeDefinition {
	return createQuantitativeDefinition('after', 'After', [
		createFactorGroup('total', 'sum', [createStaticFactor('base', 1)]),
	])
}

function buildEligibilityMatrixSpecs(): readonly EligibilityCaseSpec[] {
	const after = buildEligibilityProbePass()
	const shapedGates = createLogicalDefinition('gates', 'Gates', [
		createRule('r', [createAtom('age', 'from', 18)], createAtom('ok', 'equals', true)),
	])
	const refusedPass = createAdultPass('above', 5)
	const plainGates = createLogicalDefinition('gates', 'Gates', [
		createRule('r', [createAtom('x', 'equals', 1)], createAtom('ok', 'equals', true)),
	])
	const mixedFaultGates = createLogicalDefinition('gates', 'Gates', [
		createRule('missing', [createAtom('missing', 'above', 0)], createAtom('m', 'equals', true)),
		createRule('r', [createAtom('x', 'equals', 1)], createAtom('ok', 'equals', true)),
	])
	const effects: readonly QualificationEffect[] = QUALIFICATION_EFFECTS
	const scopedEntries = (['global', 'scoped'] as const).flatMap((rulingScope) => {
		const scopeOption = rulingScope === 'scoped' ? { scope: 'wind' } : {}
		return effects.flatMap((effect): readonly EligibilityCaseSpec[] => {
			const ruling = createRuling('r', 'gates', 'r', effect, scopeOption)
			const settledDefinition = createQualificationDefinition('d', 'D', [plainGates, after], {
				rulings: [ruling],
			})
			const faultedDefinition = createQualificationDefinition('d', 'D', [mixedFaultGates, after], {
				rulings: [ruling],
			})
			const unreadRuling = createRuling('missing', 'gates', 'missing', effect, scopeOption)
			const unreadDefinition = createQualificationDefinition('d', 'D', [mixedFaultGates, after], {
				rulings: [unreadRuling],
			})
			return [
				{
					label: `settled ${rulingScope} unmet ${effect}`,
					subject: {
						door: 'admitted',
						passStatus: 'settled',
						rulingScope,
						ruleState: 'unmet',
						rulingEffect: effect,
					},
					run: () => runEligibilityScenarioResult({ x: 2 }, settledDefinition),
				},
				{
					label: `settled ${rulingScope} met ${effect}`,
					subject: {
						door: 'admitted',
						passStatus: 'settled',
						rulingScope,
						ruleState: 'met',
						rulingEffect: effect,
					},
					run: () => runEligibilityScenarioResult({ x: 1 }, settledDefinition),
				},
				{
					label: `faulted ${rulingScope} unmet ${effect}`,
					subject: {
						door: 'admitted',
						passStatus: 'faulted',
						rulingScope,
						ruleState: 'unmet',
						rulingEffect: effect,
					},
					run: () => runEligibilityScenarioResult({ x: 2 }, faultedDefinition),
				},
				{
					label: `faulted ${rulingScope} unread ${effect}`,
					subject: {
						door: 'admitted',
						passStatus: 'faulted',
						rulingScope,
						ruleState: 'unread',
						rulingEffect: effect,
					},
					run: () => runEligibilityScenarioResult({ x: 1 }, unreadDefinition),
				},
				{
					label: `faulted ${rulingScope} met ${effect}`,
					subject: {
						door: 'admitted',
						passStatus: 'faulted',
						rulingScope,
						ruleState: 'met',
						rulingEffect: effect,
					},
					run: () => runEligibilityScenarioResult({ x: 1 }, faultedDefinition),
				},
			]
		})
	})
	return [
		{
			label: 'door refused',
			subject: {
				door: 'refused',
				passStatus: 'refused',
				rulingScope: 'absent',
				ruleState: 'absent',
				rulingEffect: 'absent',
			},
			run: () =>
				runEligibilityScenarioResult(
					{},
					createQualificationDefinition('d', 'D', [shapedGates, after], {
						rulings: [createRuling('r', 'gates', 'r', 'restriction')],
						shape: objectShape({ age: numberShape() }),
					}),
				),
		},
		{
			label: 'pass refused',
			subject: {
				door: 'admitted',
				passStatus: 'refused',
				rulingScope: 'global',
				ruleState: 'unread',
				rulingEffect: 'restriction',
			},
			run: () =>
				runEligibilityScenarioResult(
					{ age: 10 },
					createQualificationDefinition('d', 'D', [refusedPass, after], {
						rulings: [createRuling('ok', 'tier', 'ok', 'restriction')],
					}),
					false,
				),
		},
		{
			label: 'settled without rulings',
			subject: {
				door: 'admitted',
				passStatus: 'settled',
				rulingScope: 'absent',
				ruleState: 'absent',
				rulingEffect: 'absent',
			},
			run: () =>
				runEligibilityScenarioResult(
					{ x: 1 },
					createQualificationDefinition('d', 'D', [plainGates, after]),
				),
		},
		{
			label: 'faulted without rulings',
			subject: {
				door: 'admitted',
				passStatus: 'faulted',
				rulingScope: 'absent',
				ruleState: 'absent',
				rulingEffect: 'absent',
			},
			run: () =>
				runEligibilityScenarioResult(
					{},
					createQualificationDefinition('d', 'D', [plainGates, after]),
				),
		},
		...scopedEntries,
	]
}

function runEligibilityScenarioResult(
	subject: Subject,
	definition: QualificationDefinition,
	validate = true,
): QualificationResult {
	const qualifier = createQualifier({ validate })
	try {
		return qualifier.qualify(subject, definition)
	} finally {
		qualifier.destroy()
	}
}

/** Projects a live `QualificationResult` into the eligibility matrix outcome keys. */
export function observeEligibilityCase(result: QualificationResult): MatrixSubject {
	return {
		eligibility: result.eligibility,
		scoped: result.scopes.wind ?? 'absent',
		continues: result.derivations.some((entry) => entry.id === 'after') ? 'yes' : 'no',
	}
}

/** Drives every eligibility matrix scenario through a real `Qualifier` and returns `MatrixCase` rows. */
export function buildEligibilityMatrixCases(): readonly MatrixCase[] {
	return buildEligibilityMatrixSpecs().map((spec) => ({
		label: spec.label,
		subject: spec.subject,
		observed: observeEligibilityCase(spec.run()),
	}))
}

/** Creates a fresh `Qualifier` context for lifecycle state-scenario execution. */
export function createLifecycleContext(): QualifierLifecycleContext {
	const destroyed = createRecorder<readonly []>()
	const qualifier = createQualifier({ on: { destroy: destroyed.handler } })
	return {
		qualifier,
		definition: buildGatesDefinition(),
		destroyed,
		outcomes: [],
	}
}

/** Observes one `(from, event)` pair against a fresh real `Qualifier` instance. */
export function observeLifecycleOutcome(
	from: QualifierLifecycleState,
	event: QualifierLifecycleEvent,
): Readonly<{ to: QualifierLifecycleState; outcome: string }> {
	const context = createLifecycleContext()
	if (from === 'destroyed') context.qualifier.destroy()
	const outcome = driveLifecycleEvent(context, event)
	const postRefusal = captureError(() => context.qualifier.validate(context.definition))
	const to: QualifierLifecycleState =
		event === 'destroy' || isQualifierError(postRefusal) ? 'destroyed' : 'active'
	context.qualifier.destroy()
	return { to, outcome }
}

function driveLifecycleEvent(
	context: QualifierLifecycleContext,
	event: QualifierLifecycleEvent,
): string {
	if (event === 'destroy') {
		context.qualifier.destroy()
		return 'destroyed'
	}
	const thrown = captureError(() =>
		event === 'qualify'
			? context.qualifier.qualify({ licensed: true }, context.definition)
			: context.qualifier.validate(context.definition),
	)
	if (thrown !== undefined) {
		if (isQualifierError(thrown) && thrown.code === 'DESTROYED') return 'refused'
		throw thrown
	}
	return event === 'qualify' ? 'result' : 'validation'
}

/** Drives every `(from, event)` lifecycle pair through real `Qualifier` calls and returns `MatrixCase` rows. */
export function buildLifecycleMatrixCases(): readonly MatrixCase[] {
	return QUALIFIER_LIFECYCLE_STATES.flatMap((from) =>
		QUALIFIER_LIFECYCLE_EVENTS.map((event) => {
			const observed = observeLifecycleOutcome(from, event)
			return {
				label: `${from} -> ${event}`,
				subject: { from, event },
				observed,
			}
		}),
	)
}

/** Builds sequential `StateScenario` transitions proving the `Qualifier` lifecycle statechart. */
export function buildLifecycleScenarios(): ReadonlyArray<
	StateScenario<QualifierLifecycleState, QualifierLifecycleEvent, QualifierLifecycleContext>
> {
	return [
		{
			transition: {
				name: 'active qualify stays active',
				from: 'active',
				event: 'qualify',
				to: 'active',
			},
			arrange: () => {},
			act: (context) => {
				context.outcomes.push(driveLifecycleEvent(context, 'qualify'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'result') throw new Error(`Expected result, got ${String(last)}`)
				if (context.destroyed.count !== 0)
					throw new Error('Expected active qualifier not destroyed')
			},
		},
		{
			transition: {
				name: 'active validate stays active',
				from: 'active',
				event: 'validate',
				to: 'active',
			},
			arrange: () => {},
			act: (context) => {
				context.outcomes.push(driveLifecycleEvent(context, 'validate'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'validation') throw new Error(`Expected validation, got ${String(last)}`)
				if (context.destroyed.count !== 0)
					throw new Error('Expected active qualifier not destroyed')
			},
		},
		{
			transition: {
				name: 'active destroy enters destroyed',
				from: 'active',
				event: 'destroy',
				to: 'destroyed',
			},
			arrange: () => {},
			act: (context) => {
				context.outcomes.push(driveLifecycleEvent(context, 'destroy'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'destroyed') throw new Error(`Expected destroyed, got ${String(last)}`)
				if (context.destroyed.count !== 1) throw new Error('Expected destroy event once')
			},
		},
		{
			transition: {
				name: 'destroyed qualify refuses and stays destroyed',
				from: 'destroyed',
				event: 'qualify',
				to: 'destroyed',
			},
			arrange: (context) => {
				context.qualifier.destroy()
			},
			act: (context) => {
				context.outcomes.push(driveLifecycleEvent(context, 'qualify'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'refused') throw new Error(`Expected refused, got ${String(last)}`)
				if (context.destroyed.count !== 1) throw new Error('Expected destroy count to stay 1')
			},
		},
		{
			transition: {
				name: 'destroyed validate refuses and stays destroyed',
				from: 'destroyed',
				event: 'validate',
				to: 'destroyed',
			},
			arrange: (context) => {
				context.qualifier.destroy()
			},
			act: (context) => {
				context.outcomes.push(driveLifecycleEvent(context, 'validate'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'refused') throw new Error(`Expected refused, got ${String(last)}`)
				if (context.destroyed.count !== 1) throw new Error('Expected destroy count to stay 1')
			},
		},
		{
			transition: {
				name: 'destroyed destroy stays destroyed idempotently',
				from: 'destroyed',
				event: 'destroy',
				to: 'destroyed',
			},
			arrange: (context) => {
				context.qualifier.destroy()
			},
			act: (context) => {
				context.outcomes.push(driveLifecycleEvent(context, 'destroy'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'destroyed') throw new Error(`Expected destroyed, got ${String(last)}`)
				if (context.destroyed.count !== 1) throw new Error('Expected destroy count to stay 1')
			},
		},
	]
}
