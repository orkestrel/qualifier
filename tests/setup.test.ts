import { describe, expect, it } from 'vitest'
import { createQualifier, isQualificationDefinition } from '@src/core'
import {
	createAtom,
	createFieldFactor,
	createLogicalDefinition,
	createLogicalReasoner,
	createQuantitativeReasoner,
	createRule,
	createStaticFactor,
	isReasonResult,
} from '@orkestrel/reason'
import { createRecorder, requireValue } from '@orkestrel/test'
import * as setup from './setup.js'

const FIXTURES = setup.collectDefinitionBuilders(setup)

describe('adversarial records', () => {
	it('closes a cycle a structural walk meets', () => {
		const record = setup.buildCyclicRecord()

		expect(record.id).toBe('cycle')
		expect(record.self).toBe(record)
		// `JSON.stringify` finds the cycle by a mechanism the builder does not share.
		expect(() => JSON.stringify(record)).toThrow(TypeError)
	})

	it('nests one level per requested depth above a leaf', () => {
		const deep = setup.buildDeepRecord(setup.GUARD_DEPTH)
		const levels = setup.collectNesting(deep)

		expect(levels.length - 1).toBe(setup.GUARD_DEPTH)
		expect(levels.at(-1)).toEqual({ value: 'leaf' })
		// The serialized form counts the same links without descending them.
		expect(JSON.stringify(deep).split('"nested"').length - 1).toBe(setup.GUARD_DEPTH)
	})

	it('returns the bare leaf at zero depth', () => {
		const shallow = setup.buildDeepRecord(0)

		expect(setup.collectNesting(shallow).length - 1).toBe(0)
		expect(shallow).toEqual({ value: 'leaf' })
	})

	it('builds a prototype-free record without polluting the shared prototype', () => {
		const record = setup.buildHostileRecord()

		expect(record.id).toBe('hostile')
		expect(Object.getPrototypeOf(record)).toBeNull()
		// A guard walking the prototype chain reaches nothing, so `hasOwnProperty` is unreachable.
		expect('toString' in record).toBe(false)
		expect('hasOwnProperty' in record).toBe(false)
		// The builder's `__proto__` literal must stay inert rather than reaching every other suite.
		expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false)
	})

	it('carries an own `__proto__` key so a guard walking own properties meets it', () => {
		const record = setup.buildHostileRecord()

		// A genuinely hostile record carries `__proto__` as an own key, not as a prototype swap.
		expect(Object.getOwnPropertyNames(record)).toContain('__proto__')
		expect(Object.getPrototypeOf(record)).toBeNull()
	})
})

describe('orderings', () => {
	it('builds every distinct ordering of a list', () => {
		const orderings = setup.buildPermutations(['a', 'b', 'c'])
		const spellings = orderings.map((ordering) => ordering.join(''))

		expect(spellings.sort()).toEqual(['abc', 'acb', 'bac', 'bca', 'cab', 'cba'])
		// Counting the distinct spellings is a second mechanism: it disagrees with the list
		// whenever one ordering is repeated instead of built.
		expect(new Set(spellings).size).toBe(orderings.length)
	})

	it('builds one empty ordering for an empty list and never returns the caller list', () => {
		const list = ['only']
		const orderings = setup.buildPermutations(list)

		expect(setup.buildPermutations([])).toEqual([[]])
		expect(orderings).toEqual([['only']])
		expect(orderings[0]).not.toBe(list)
	})
})

describe('qualification fixtures', () => {
	it('exports every qualification definition builder its suites import', () => {
		expect([...FIXTURES.keys()].sort()).toEqual(
			[
				'buildCapExcessGatesDefinition',
				'buildConditionDefinition',
				'buildContinuingLogicalDefinition',
				'buildDottedFieldDefinition',
				'buildEvidenceSnapshotDefinition',
				'buildGatesDefinition',
				'buildMessageDefinition',
				'buildReferralDefinition',
				'buildScopedWindDefinition',
			].sort(),
		)
	})

	it('points every ruling at a logical rule its own definition declares', () => {
		expect(setup.countFixtures(FIXTURES, setup.countRulings)).toBeGreaterThan(0)
		expect(
			setup.reportFixtures(FIXTURES, (name, builder) =>
				setup.inspectRulingTargets(setup.buildDefinition(name, builder)),
			),
		).toEqual(setup.buildCleanReport(FIXTURES))
	})

	it('reads a prior pass only after that pass is declared', () => {
		expect(setup.countFixtures(FIXTURES, setup.countQualificationReads)).toBeGreaterThan(0)
		expect(
			setup.reportFixtures(FIXTURES, (name, builder) =>
				setup.inspectPassReads(setup.buildDefinition(name, builder)),
			),
		).toEqual(setup.buildCleanReport(FIXTURES))
	})

	it('names a declared pass in every qualification message placeholder', () => {
		expect(setup.countFixtures(FIXTURES, setup.countQualificationPlaceholders)).toBeGreaterThan(0)
		expect(
			setup.reportFixtures(FIXTURES, (name, builder) =>
				setup.inspectPlaceholderTargets(setup.buildDefinition(name, builder)),
			),
		).toEqual(setup.buildCleanReport(FIXTURES))
	})

	it('returns an equal but unshared definition on every call', () => {
		expect(setup.reportFixtures(FIXTURES, setup.inspectFreshness)).toEqual(
			setup.buildCleanReport(FIXTURES),
		)
	})
})

describe('owned runs', () => {
	it('settles each answer builder with what a case gives', () => {
		expect(isReasonResult(setup.buildLogicalAnswer())).toBe(true)
		expect(isReasonResult(setup.buildQuantitativeAnswer())).toBe(true)
		expect(setup.buildLogicalAnswer({ count: 2 }).count).toBe(2)
		expect(setup.buildQuantitativeAnswer({ value: 7 }).value).toBe(7)
	})

	it('requires a verdict that agrees with what the result names', () => {
		const { result } = setup.runQualification({ x: 1 }, setup.buildGatesDefinition())
		expect(setup.requireVerdict(result)).toBe(result)
		const refusals = [{ cause: 'depth', depth: 1 }] as const
		expect(() => setup.requireVerdict({ ...result, success: true, refusals })).toThrow(
			'success is true beside 1 refusals',
		)
		expect(() =>
			setup.requireVerdict({ ...result, success: false, refusals: [], faults: [] }),
		).toThrow('success is false beside 0 refusals and 0 faults')
	})

	it('requires the same of one derivation', () => {
		const { result } = setup.runQualification({ total: 1 }, setup.buildCapExcessGatesDefinition())
		const derivation = requireValue(result.derivations[0])
		expect(setup.requireVerdict(derivation)).toBe(derivation)
		expect(() => setup.requireVerdict({ ...derivation, success: false })).toThrow(
			'success is false beside 0 refusals and 0 faults',
		)
	})

	it('shifts one member after its first read, and no other', () => {
		const answer = setup.createShiftingAnswer({ a: 1, b: 2 }, 'a', 3)
		expect([answer.b, answer.a, answer.a, answer.b, answer.a]).toEqual([2, 1, 3, 2, 3])
	})

	it('counts each read of an answer by its path, at every depth', () => {
		const reads = createRecorder<readonly [path: string]>()
		const answer = setup.createCountedAnswer({ a: { b: [1] } }, reads)
		const list: unknown = Reflect.get(Object(Reflect.get(answer, 'a')), 'b')
		expect(Array.isArray(list)).toBe(true)
		expect(Reflect.get(Object(list), '0')).toBe(1)
		expect(Reflect.get(answer, 'a')).toEqual({ b: [1] })
		expect(reads.calls.slice(0, 4)).toEqual([['.a'], ['.a.b'], ['.a.b.0'], ['.a']])
	})

	it('collects texts at every depth, its keys when asked, and none under an omitted key', () => {
		const value = { a: 'x', b: [{ c: 'y' }, 1, null], trace: ['z'] }
		expect(setup.collectTexts(value, false)).toEqual(['x', 'y', 'z'])
		expect(setup.collectTexts(value, true, ['trace'])).toEqual(['a', 'x', 'b', 'c', 'y'])
	})

	it('creates passes a qualification definition admits', () => {
		for (const pass of [
			setup.createRulePass(),
			setup.createAdultPass('equals', true),
			setup.createFactorPass(createStaticFactor('flat', 1)),
		]) {
			const definition = setup.createPassDefinition(pass)
			expect(isQualificationDefinition(definition)).toBe(true)
			expect(setup.inspectRulingTargets(definition)).toEqual([])
		}
	})

	it('finds a text the run never read, in a finding, a derivation, and a scope', () => {
		const run = setup.runQualification(
			{ id: 'risk', total: 1 },
			setup.buildCapExcessGatesDefinition(),
		)
		expect(setup.scanOwnedTexts(run)).toEqual([])
		const { result } = run
		const findings = result.findings.map((finding) => ({ ...finding, rule: 'a sentence' }))
		expect(setup.scanOwnedTexts({ ...run, result: { ...result, findings } })).toEqual([
			'a sentence',
		])
		const refusals = [{ cause: 'thrown', message: 'another sentence' }] as const
		const derivations = result.derivations.map((derivation) => ({ ...derivation, refusals }))
		expect(new Set(setup.scanOwnedTexts({ ...run, result: { ...result, derivations } }))).toEqual(
			new Set(['another sentence']),
		)
		const scopes = { 'a scope': 'eligible' } as const
		expect(setup.scanOwnedTexts({ ...run, result: { ...result, scopes } })).toEqual(['a scope'])
	})
})

describe('failing engine', () => {
	it('answers one shared failing result per subject reasoned', () => {
		const pass = requireValue(
			setup.buildGatesDefinition().passes[0],
			'the gates fixture declares a pass',
		)

		expect(setup.FAILING_RESULT).toEqual({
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
		})
		expect(setup.reasonFailing({ id: 'subject' }, pass)).toBe(setup.FAILING_RESULT)
		expect(setup.reasonFailing([{ id: 'first' }, { id: 'second' }], pass)).toEqual([
			setup.FAILING_RESULT,
			setup.FAILING_RESULT,
		])
	})

	it('fails every pass with the same trace and refusal', () => {
		const engine = setup.createFailingEngine()
		const passes = setup.buildCapExcessGatesDefinition().passes
		const quantitative = requireValue(passes[0], 'the cap fixture declares a quantitative pass')
		const logical = requireValue(passes.at(-1), 'the cap fixture declares a logical pass')

		const derived = engine.reason({ id: 'subject' }, quantitative)
		expect(derived.success).toBe(false)
		expect(derived.trace).toEqual(['engine trace'])
		expect(derived.refusals).toEqual([{ cause: 'definition', group: 'limit' }])
		// The failure is the engine's, not the definition's, so a logical pass fails identically.
		expect(engine.reason({ id: 'subject' }, logical)).toEqual(derived)

		const subjects = [{ id: 'first' }, { id: 'second' }, { id: 'third' }]
		const batch = engine.reason(subjects, quantitative)
		expect(batch.length).toBe(subjects.length)
		expect(batch.filter((result) => result.success)).toEqual([])

		engine.destroy()
		expect(engine.reason({ id: 'subject' }, quantitative)).toEqual(derived)
	})

	it('claims support and validity while holding no reasoner', () => {
		const engine = setup.createFailingEngine()
		const pass = requireValue(
			setup.buildGatesDefinition().passes[0],
			'the gates fixture declares a pass',
		)

		// A consumer that queries before reasoning is never diverted away from the failure.
		expect(engine.supports('logical')).toBe(true)
		expect(engine.supports('symbolic')).toBe(true)
		expect(engine.validate(pass)).toEqual({ valid: true, errors: [], warnings: [] })

		expect(engine.reasoners()).toEqual([])
		expect(engine.reasoner('quantitative')).toBeUndefined()
		engine.register(createQuantitativeReasoner())
		expect(engine.reasoners()).toEqual([])
		expect(engine.reasoner('quantitative')).toBeUndefined()
	})
})

describe('contract, engine, and matrix setup helpers', () => {
	it('builds canonical contract cases for definitions, results, and members', () => {
		const cases = setup.buildQualifierContractCases()
		expect(cases.definitions.length).toBeGreaterThan(0)
		expect(cases.results.length).toBeGreaterThan(0)
		expect(cases.members.length).toBeGreaterThan(0)
		expect(cases.definitions.every((row) => row.wire.is(row.positive))).toBe(true)
	})

	it('counts validations on a counting reason engine and answers canned values', () => {
		const engine = setup.createCountingReason({ reasoners: [createLogicalReasoner()] })
		const pass = setup.createRulePass()
		engine.validate(pass)
		expect(engine.validations.count).toBe(1)
		engine.destroy()

		const canned = setup.createCannedEngine(setup.buildLogicalAnswer())
		expect(canned.reason({}, pass)).toEqual(setup.buildLogicalAnswer())
		canned.destroy()
	})

	it('builds default findings and checks forbidden keys and field paths', () => {
		const finding = setup.buildFinding({
			id: 'f',
			pass: 'gates',
			rule: 'r',
			effect: 'restriction',
			state: 'met',
		})
		expect(finding.checks).toEqual([])

		const seen: string[] = []
		setup.expectNoForbiddenKeys({ ok: true, nested: { total: 5 } }, (actual, path) => {
			seen.push(`${String(actual)}:${path}`)
		})
		expect(seen).toContain('true:result.nested.total')

		expect(setup.matchesFieldPath(['a', 'b'], ['a', 'b'])).toBe(true)
		expect(setup.matchesFieldPath('a.b', ['a', 'b'])).toBe(true)
		expect(setup.matchesFieldPath(undefined, ['a'])).toBe(false)
	})

	it('collects pass fields, placeholders, builders, and foreign refusals', () => {
		expect(setup.isBuilder(() => 1)).toBe(true)
		expect(setup.isBuilder((x: number) => x)).toBe(false)

		const logical = createLogicalDefinition('g', 'G', [
			createRule('r', [createAtom(['age'], 'above', 0)], createAtom('ok', 'equals', true)),
		])
		const quantitative = setup.createFactorPass(createFieldFactor('f', ['income']))
		expect(setup.collectPassFields(logical)).toEqual([['age'], 'ok'])
		expect(setup.collectPassFields(quantitative)).toEqual([['income']])
		expect(setup.collectPlaceholders(setup.buildMessageDefinition())).toContain('age')

		const refused = setup.runForeignRefusal('unsolved')
		expect(refused.result.refusals).toEqual([
			{ cause: 'unsolved', rule: 'a', field: 'x', operator: 'equals', actual: 1, path: ['gates'] },
		])
	})

	it('builds eligibility and lifecycle matrix cases and scenarios', () => {
		const qualifier = createQualifier()
		const sample = qualifier.qualify({ licensed: true }, setup.buildGatesDefinition())
		qualifier.destroy()

		expect(setup.observeEligibilityCase(sample)).toEqual({
			eligibility: 'eligible',
			scoped: 'absent',
			continues: 'no',
		})
		expect(setup.buildEligibilityMatrixCases().length).toBeGreaterThan(10)

		const context = setup.createLifecycleContext()
		expect(context.destroyed.count).toBe(0)
		context.qualifier.destroy()

		expect(setup.observeLifecycleOutcome('active', 'qualify')).toEqual({
			to: 'active',
			outcome: 'result',
		})
		expect(setup.observeLifecycleOutcome('destroyed', 'validate')).toEqual({
			to: 'destroyed',
			outcome: 'refused',
		})
		expect(setup.buildLifecycleMatrixCases()).toHaveLength(6)
		expect(setup.buildLifecycleScenarios()).toHaveLength(6)
	})
})
