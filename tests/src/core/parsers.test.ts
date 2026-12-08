import {
	createQualificationDefinition,
	createQualifier,
	createRuling,
	parseQualificationDefinition,
	parseQualificationResult,
	projectQualificationResult,
} from '@src/core'
import { createAtom, createLogicalDefinition, createRule } from '@orkestrel/reason'
import { describe, expect, it } from 'vitest'

describe('parsers', () => {
	const gates = createLogicalDefinition('gates', 'Eligibility gates', [
		createRule(
			'licensed',
			[createAtom('licensed', 'equals', false)],
			createAtom('blocked', 'equals', true),
		),
	])

	it('round-trips a valid QualificationDefinition JSON payload and refuses invalid JSON or off-contract records', () => {
		const definition = createQualificationDefinition('standard', 'Standard eligibility', [gates], {
			description: 'Core gates',
			rulings: [createRuling('license', 'gates', 'licensed', 'restriction')],
		})
		expect(parseQualificationDefinition(JSON.stringify(definition))).toEqual(definition)
		expect(parseQualificationDefinition('not json')).toBeUndefined()
		expect(
			parseQualificationDefinition(JSON.stringify({ ...definition, extra: true })),
		).toBeUndefined()
		expect(
			parseQualificationDefinition(JSON.stringify({ id: '', name: 'Standard', passes: [gates] })),
		).toBeUndefined()
	})

	it('round-trips a real QualificationResult JSON payload and fails safe on invalid input', () => {
		const definition = createQualificationDefinition('standard', 'Standard eligibility', [gates], {
			rulings: [createRuling('license', 'gates', 'licensed', 'restriction')],
		})
		const qualifier = createQualifier()
		const evaluated = qualifier.qualify({ id: 'risk-1', licensed: false }, definition)
		const projected = projectQualificationResult(evaluated)
		expect(parseQualificationResult(JSON.stringify(evaluated))).toEqual(evaluated)
		expect(parseQualificationResult(JSON.stringify(projected))).toEqual(projected)
		expect(parseQualificationResult('not json')).toBeUndefined()
		expect(parseQualificationResult('{}')).toBeUndefined()
		qualifier.destroy()
	})
})
