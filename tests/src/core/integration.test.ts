import { describe, expect, it } from 'vitest'
import * as barrel from '@src/core'
import {
	isQualificationResult,
	projectQualificationResult,
	qualificationResultContract,
} from '@src/core'
import { REASON_REFUSAL_CAUSES } from '@orkestrel/reason'
import { requireValue } from '@orkestrel/test'
import {
	FAULTED_QUALIFICATIONS,
	PASSED_QUALIFICATIONS,
	REFUSED_QUALIFICATIONS,
	scanOwnedTexts,
} from '../../setup.js'

describe('qualifier — every refused run names a cause', () => {
	it('runs every cause', () => {
		expect(Object.keys(REFUSED_QUALIFICATIONS).sort()).toEqual([...REASON_REFUSAL_CAUSES].sort())
	})

	it.each(REASON_REFUSAL_CAUSES)('%s, under its pass', (cause) => {
		const { definition, result } = REFUSED_QUALIFICATIONS[cause]()
		const passes = definition.passes.map((pass) => pass.id)
		expect(result.success).toBe(false)
		expect(result.eligibility).toBe('referral')
		expect(result.refusals.map((refusal) => refusal.cause)).toContain(cause)
		expect(result.refusals.map((refusal) => refusal.path)).toEqual(
			result.refusals.map(() => passes),
		)
		expect(isQualificationResult(result)).toBe(true)
		expect(qualificationResultContract.audit(projectQualificationResult(result))).toEqual([])
	})

	it('a faulted input is a fault and nothing else', () => {
		for (const run of FAULTED_QUALIFICATIONS) {
			const { result } = run()
			expect(result.faults).not.toEqual([])
			expect(result.refusals).toEqual([])
			expect(result.success).toBe(false)
			expect(qualificationResultContract.audit(projectQualificationResult(result))).toEqual([])
		}
	})
})

describe('qualifier — the ownership proof: a result holds no sentence of this package', () => {
	it('every text of a passing run is one it read', () => {
		for (const run of PASSED_QUALIFICATIONS) {
			const passed = run()
			expect(passed.result.success).toBe(true)
			expect(scanOwnedTexts(passed)).toEqual([])
		}
		const slots = PASSED_QUALIFICATIONS.flatMap((run) => run().result.findings).flatMap((finding) =>
			(finding.message ?? []).filter((part) => typeof part !== 'string'),
		)
		expect(slots).not.toEqual([])
	})

	it('every text of a faulted run is one it read', () => {
		for (const run of FAULTED_QUALIFICATIONS) expect(scanOwnedTexts(run())).toEqual([])
	})

	it.each(REASON_REFUSAL_CAUSES)('every text of a run refused as %s is one it read', (cause) => {
		const refused = REFUSED_QUALIFICATIONS[cause]()
		expect(scanOwnedTexts(refused)).toEqual([])
		const messages = refused.result.refusals.flatMap((refusal) => refusal.message ?? [])
		expect(new Set(messages)).toEqual(new Set(refused.thrown === undefined ? [] : [refused.thrown]))
	})

	it('the scan can fail: a prefixed message, a prefixed path, and a filled message are found', () => {
		const thrown = REFUSED_QUALIFICATIONS.thrown()
		const refusal = requireValue(thrown.result.refusals[0])
		const message = `tier: ${refusal.message}`
		const prefixed = { ...thrown.result, refusals: [{ ...refusal, message }] }
		expect(scanOwnedTexts({ ...thrown, result: prefixed })).toEqual([message])
		const pathed = { ...thrown.result, refusals: [{ ...refusal, path: ['tier: '] }] }
		expect(scanOwnedTexts({ ...thrown, result: pathed })).toEqual(['tier: '])

		const passed = requireValue(PASSED_QUALIFICATIONS[1])()
		const finding = requireValue(passed.result.findings[0])
		const filled = { ...finding, message: ['Coastal surcharge on 10 seats'] }
		expect(scanOwnedTexts({ ...passed, result: { ...passed.result, findings: [filled] } })).toEqual(
			['Coastal surcharge on 10 seats'],
		)
	})

	it('the barrel exports no name that renders or interpolates', () => {
		const names = Object.keys(barrel)
		expect(names).toContain('createQualifier')
		expect(names.filter((name) => /^(?:render|interpolate)/.test(name))).toEqual([])
	})
})
