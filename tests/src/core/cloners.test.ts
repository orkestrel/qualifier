import { describe, expect, it } from 'vitest'
import { cloneList, cloneMembers, cloneReasonResult } from '@src/core'
import { createCheck, createFact, isReasonResult } from '@orkestrel/reason'
import { createHostileValues, invokeUnchecked } from '@orkestrel/test'
import {
	buildDeductiveAnswer,
	buildLogicalAnswer,
	buildQuantitativeAnswer,
	buildSymbolicAnswer,
	createShiftingAnswer,
} from '../../setup.js'

describe('cloneList', () => {
	it('copies a list, each entry through the cloner given', () => {
		const list = ['a', 'b']
		expect(cloneList(list)).toEqual(list)
		expect(cloneList(list)).not.toBe(list)
		expect(cloneList([1, 2], (entry) => [entry])).toEqual([[1], [2]])
		expect(cloneList([])).toEqual([])
	})

	it('gives what is no list as it is', () => {
		for (const value of ['a', undefined, null, { length: 1 }]) expect(cloneList(value)).toBe(value)
	})
})

describe('cloneMembers', () => {
	it('reads each named member that is there, through its cloner where it has one', () => {
		const value = { a: [1], b: undefined, c: 3 }
		const cloned = cloneMembers(value, ['a', 'b', 'gone'], { a: cloneList })
		expect(cloned).toEqual({ a: [1], b: undefined })
		expect(Object.keys(Object(cloned))).toEqual(['a', 'b'])
		expect(Reflect.get(Object(cloned), 'a')).not.toBe(value.a)
	})

	it('reads an accessor of a class, and a symbol', () => {
		const key = Symbol('key')
		const value = Object.assign(
			new (class {
				get a() {
					return 1
				}
			})(),
			{ [key]: 2 },
		)
		expect(cloneMembers(value, ['a', key])).toEqual({ a: 1, [key]: 2 })
	})

	it('gives what has no members as it is', () => {
		const list = [1]
		expect(cloneMembers(list, ['0'])).toBe(list)
		for (const value of ['a', 1, undefined, null]) expect(cloneMembers(value, ['a'])).toBe(value)
	})
})

describe('cloneReasonResult', () => {
	const rest = { success: true, trace: [], refusals: [], faults: [], repairs: [], defaulted: [] }

	it('copies a result of each reasoning, its members equal', () => {
		for (const result of [
			buildQuantitativeAnswer({ trace: ['a'] }),
			buildLogicalAnswer({
				rules: [
					{
						id: 'a',
						state: 'met',
						premises: ['met'],
						checks: [{ check: createCheck('x', 'equals', 1), state: 'met', actual: 1 }],
					},
				],
			}),
			{ reasoning: 'symbolic', solutions: { x: 1 }, bindings: { y: 2 }, ...rest },
			{ reasoning: 'deductive', derived: [createFact('f', 'p', ['a'])], proof: [], ...rest },
		]) {
			const cloned = cloneReasonResult(result)
			expect(isReasonResult(result)).toBe(true)
			expect(cloned).toEqual(result)
			expect(cloned).not.toBe(result)
		}
	})

	it('carries what a check and a refusal read by identity, and owns the rest', () => {
		const actual = [1]
		const checks = [{ check: createCheck(['x'], 'equals', 1), state: 'unmet', actual }] as const
		const rules = [{ id: 'a', state: 'unmet', premises: ['unmet'], checks }] as const
		const refusals = [{ cause: 'value', path: ['p'], actual }] as const
		const result = buildLogicalAnswer({ success: false, rules, refusals })
		const cloned = cloneReasonResult(result)
		if (cloned?.reasoning !== 'logical') throw new Error('A logical result clones as one')
		expect(cloned.rules[0]?.checks[0]?.actual).toBe(actual)
		expect(cloned.refusals[0]?.actual).toBe(actual)
		expect(cloned.rules[0]).not.toBe(rules[0])
		expect(cloned.rules[0]?.checks[0]?.check.field).not.toBe(checks[0].check.field)
		expect(cloned.refusals[0]?.path).not.toBe(refusals[0].path)
	})

	it('drops a member its contract does not name', () => {
		const refusals = [{ cause: 'depth', extra: 1 }] as const
		const cloned = cloneReasonResult({ ...buildLogicalAnswer({ success: false, refusals }), x: 1 })
		expect(cloned).toEqual(buildLogicalAnswer({ success: false, refusals: [{ cause: 'depth' }] }))
	})

	it.each<[string, Record<string, unknown>]>([
		['no actual on a check', { rules: [{ id: 'a', state: 'met', premises: [], checks: [{}] }] }],
		['a rule that is no record', { rules: [1] }],
		['a refusal that is a list', { refusals: [[]] }],
		['a refusal of no cause', { refusals: [{}] }],
		['refusals that are no list', { refusals: 'none' }],
		['a fault of no reason', { faults: [{ path: 'x' }] }],
		['a fault with an undeclared member', { faults: [{ reason: 'hidden', path: ['x'], y: 1 }] }],
		['a hole in the trace', { trace: Array.from({ length: 1 }) }],
		['no verdict', { success: undefined }],
	])('refuses a result with %s, as its guard does', (_name, overrides) => {
		const answer = { ...buildLogicalAnswer(), ...overrides }
		expect(isReasonResult(answer)).toBe(false)
		expect(cloneReasonResult(answer)).toBeUndefined()
	})

	it('refuses every value that is no result, without throwing', () => {
		const revocable = Proxy.revocable({}, {})
		revocable.revoke()
		for (const value of [...createHostileValues(), revocable.proxy, undefined, null, 'x', []]) {
			expect(cloneReasonResult(value)).toBeUndefined()
		}
	})

	it('owns symbolic solutions and bindings on a single read without sharing references', () => {
		const solutions = createShiftingAnswer({ dti: 0.3 }, 'dti', 'corrupted')
		const bindings = createShiftingAnswer({ income: 100 }, 'income', Number.NaN)
		const answer = buildSymbolicAnswer({ solutions, bindings })
		const cloned = cloneReasonResult(answer)
		if (cloned?.reasoning !== 'symbolic') throw new Error('A symbolic result clones as one')
		expect(cloned.solutions).toEqual({ dti: 0.3 })
		expect(cloned.bindings).toEqual({ income: 100 })
		expect(cloned.solutions).not.toBe(solutions)
		expect(cloned.bindings).not.toBe(bindings)
	})

	it('owns deductive derived facts, terms, proof steps, and premises on a single read', () => {
		const termRecord = { role: 'primary' }
		const factTerms = ['alice', termRecord]
		const fact = createFact('f1', 'eligible', factTerms, 0.9)
		const premiseTerms = ['alice']
		const premise = createFact('f0', 'applicant', premiseTerms)
		const step = { fact, deduction: 'rule-1', premises: [premise] }
		const derived = [createShiftingAnswer(fact, 'predicate', 999)]
		const proof = [createShiftingAnswer(step, 'deduction', 999)]
		const answer = buildDeductiveAnswer({ derived, proof })
		const cloned = cloneReasonResult(answer)
		if (cloned?.reasoning !== 'deductive') throw new Error('A deductive result clones as one')
		expect(cloned.derived).toEqual([
			{ id: 'f1', predicate: 'eligible', terms: factTerms, confidence: 0.9 },
		])
		expect(cloned.derived).not.toBe(derived)
		expect(cloned.derived[0]).not.toBe(derived[0])
		expect(cloned.derived[0]?.terms).not.toBe(factTerms)
		expect(cloned.derived[0]?.terms[1]).not.toBe(termRecord)
		expect(cloned.proof).not.toBe(proof)
		expect(cloned.proof?.[0]).not.toBe(proof[0])
		expect(cloned.proof?.[0]?.fact).not.toBe(fact)
		expect(cloned.proof?.[0]?.fact.terms).not.toBe(factTerms)
		expect(cloned.proof?.[0]?.premises).not.toBe(step.premises)
		expect(cloned.proof?.[0]?.premises[0]).not.toBe(premise)
		expect(cloned.proof?.[0]?.premises[0]?.terms).not.toBe(premiseTerms)
	})

	it('clones depth-2+ shifting objects and nested arrays inside deductive fact terms on one read', () => {
		const tagReads: number[] = []
		const shiftingInner = Object.defineProperty({}, 'tag', {
			enumerable: true,
			get() {
				tagReads.push(1)
				return tagReads.length === 1 ? 'stable' : 'corrupted'
			},
		})
		const nestedArray = ['inner']
		const outerTerm = { inner: shiftingInner, list: [nestedArray] }
		const fact = createFact('f1', 'eligible', [outerTerm])
		const answer = buildDeductiveAnswer({
			derived: [fact],
			proof: [{ fact, deduction: 'd1', premises: [fact] }],
		})
		const cloned = cloneReasonResult(answer)
		if (cloned?.reasoning !== 'deductive') throw new Error('A deductive result clones as one')
		expect(tagReads.length).toBe(3)
		nestedArray.push('mutated')
		expect(cloned.derived[0]?.terms[0]).toEqual({ inner: { tag: 'stable' }, list: [['inner']] })
		expect(cloned.proof?.[0]?.fact.terms[0]).toEqual({
			inner: { tag: 'corrupted' },
			list: [['inner']],
		})
	})

	it('preserves non-plain objects at depth 0 and depth 1+ and non-enumerable key visibility in terms', () => {
		const dt = new Date('2026-01-01T00:00:00.000Z')
		const mp = new Map([['k', 1]])
		const obj = Object.defineProperty({ visible: 1 }, 'hidden', { value: 2, enumerable: false })
		const fact = invokeUnchecked<ReturnType<typeof createFact>>(undefined, createFact, [
			'f1',
			'items',
			[dt, mp, { nestedDate: dt, nestedMap: mp }, obj],
		])
		const cloned = cloneReasonResult(buildDeductiveAnswer({ derived: [fact] }))
		if (cloned?.reasoning !== 'deductive') throw new Error('A deductive result clones as one')
		const clonedTerms: readonly unknown[] = cloned.derived[0]?.terms ?? []
		expect(clonedTerms[0]).toBe(dt)
		expect(clonedTerms[0] instanceof Date).toBe(true)
		expect(clonedTerms[1]).toBe(mp)
		expect(clonedTerms[1] instanceof Map).toBe(true)
		const nested = clonedTerms[2]
		expect(Reflect.get(Object(nested), 'nestedDate')).toBe(dt)
		expect(Reflect.get(Object(nested), 'nestedMap')).toBe(mp)
		const clonedPlain = clonedTerms[3]
		expect(Object.keys(Object(clonedPlain))).toEqual(['visible'])
		expect(Reflect.get(Object(clonedPlain), 'hidden')).toBe(2)
	})

	it.each<[string, unknown]>([
		['non-object symbolic solutions', { ...buildSymbolicAnswer(), solutions: [] }],
		['non-object symbolic bindings', { ...buildSymbolicAnswer(), bindings: 'bad' }],
		[
			'throwing symbolic solutions getter',
			{
				...buildSymbolicAnswer(),
				solutions: Object.defineProperty({}, 'dti', {
					get() {
						throw new Error('hostile getter')
					},
				}),
			},
		],
		['non-array deductive derived', { ...buildDeductiveAnswer(), derived: 'bad' }],
		['non-array deductive proof', { ...buildDeductiveAnswer(), proof: 'bad' }],
		[
			'invalid deductive fact terms',
			{ ...buildDeductiveAnswer(), derived: [{ id: 'f1', predicate: 'p', terms: 'bad' }] },
		],
		[
			'invalid deductive proof step fact',
			{
				...buildDeductiveAnswer(),
				proof: [{ fact: null, deduction: 'd1', premises: [] }],
			},
		],
	])('refuses %s without throwing', (_name, candidate) => {
		expect(() => cloneReasonResult(candidate)).not.toThrow()
		expect(cloneReasonResult(candidate)).toBeUndefined()
	})
})
