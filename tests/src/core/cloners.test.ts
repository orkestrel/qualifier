import { describe, expect, it } from 'vitest'
import { cloneList, cloneMembers, cloneReasonResult } from '@src/core'
import { createCheck, createFact, isReasonResult } from '@orkestrel/reason'
import { createHostileValues } from '@orkestrel/test'
import { buildLogicalAnswer, buildQuantitativeAnswer } from '../../setup.js'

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
})
