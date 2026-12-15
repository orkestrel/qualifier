import type { MessageSlot } from '@src/core'
import { numberShape, objectShape, stringShape } from '@orkestrel/contract'
import { describe, expect, it } from 'vitest'
import {
	assertSubject,
	collectAnswerRefusals,
	collectPassRefusals,
	combineEligibilities,
	createQualificationDefinition,
	createRuling,
	deriveFindingEligibility,
	deriveScopeEligibilities,
	describeEmptyLogicalPasses,
	describeMissingReferences,
	describeUnknownTokens,
	describeUnreadDerivations,
	expandPassFaults,
	extendQualificationDefinition,
	findMessageTokens,
	findRule,
	findUnansweredRules,
	hasReservedKey,
	isMessageSlot,
	mapEngineError,
	mergeQualificationContext,
	isQualificationDefinition,
	projectMessageSlot,
	QUALIFICATION_KEY,
	qualificationToRecord,
	quantitativeResultToDerivation,
	reasonResultToProjection,
	readsProjection,
	rulingToFinding,
	scanDefinitionShape,
	splitMessage,
} from '@src/core'
import {
	createAtom,
	createCheck,
	createConstant,
	createDeduction,
	createDeductiveDefinition,
	createEquation,
	createFactorGroup,
	createFact,
	createFieldFactor,
	createLogicalDefinition,
	createQuantitativeDefinition,
	createRule,
	createStaticFactor,
	createSymbolicDefinition,
	createVariable,
	formatField,
	ReasonError,
} from '@orkestrel/reason'
import {
	buildDeductiveAnswer,
	buildFinding,
	buildLogicalAnswer,
	buildPermutations,
	buildQuantitativeAnswer,
	buildSymbolicAnswer,
	createRulePass,
} from '../../setup.js'

const gatesPass = createLogicalDefinition('gates', 'Gates', [
	createRule(
		'licensed',
		[createAtom('licensed', 'equals', false)],
		createAtom('blocked', 'equals', true),
	),
])
const capPass = createQuantitativeDefinition('cap', 'Cap', [])

describe('helpers', () => {
	describe('combineEligibilities', () => {
		it('returns the most severe eligibility', () => {
			expect(combineEligibilities(['eligible', 'referral'])).toBe('referral')
			expect(combineEligibilities(['eligible', 'ineligible'])).toBe('ineligible')
			expect(combineEligibilities(['referral', 'ineligible'])).toBe('ineligible')
		})

		it('returns eligible for an empty list', () => {
			expect(combineEligibilities([])).toBe('eligible')
		})

		it('is order-independent over every subset and permutation of the three eligibilities', () => {
			const eligibilities: Array<'eligible' | 'referral' | 'ineligible'> = [
				'eligible',
				'referral',
				'ineligible',
			]
			const severity: Record<string, number> = { eligible: 0, referral: 1, ineligible: 2 }

			for (const mask of Array.from({ length: 8 }, (_, index) => index)) {
				const subset = eligibilities.filter((_entry, index) => (mask & (1 << index)) !== 0)
				const expected = subset.reduce<'eligible' | 'referral' | 'ineligible'>(
					(most, entry) => ((severity[entry] ?? 0) > (severity[most] ?? 0) ? entry : most),
					'eligible',
				)
				const permutationList = subset.length === 0 ? [[]] : buildPermutations(subset)
				for (const permutation of permutationList) {
					expect(combineEligibilities(permutation)).toBe(expected)
				}
			}
		})
	})

	describe('splitMessage', () => {
		it.each<[string, Record<string, unknown>, ReadonlyArray<string | MessageSlot>]>([
			['', {}, []],
			['No tokens', {}, ['No tokens']],
			['{{open', {}, ['{{open']],
			['Limit is {{limit}}', { limit: 5010 }, ['Limit is ', { field: ['limit'], actual: 5010 }]],
			['Missing {{gone}}', {}, ['Missing ', { field: ['gone'], actual: undefined }]],
			['{{a.b}}', { a: { b: 'x' } }, [{ field: ['a', 'b'], actual: 'x' }]],
			['{{ limit }}', { limit: 5 }, [{ field: ['limit'], actual: 5 }]],
			[
				'{{a}}{{b}} and {{a}}.',
				{ a: 1, b: true },
				[
					{ field: ['a'], actual: 1 },
					{ field: ['b'], actual: true },
					' and ',
					{ field: ['a'], actual: 1 },
					'.',
				],
			],
			['{{a}}', { a: Number.NaN }, [{ field: ['a'], actual: Number.NaN }]],
			['{{a}}', { a: null }, [{ field: ['a'], actual: null }]],
			['{{constructor}}', {}, [{ field: ['constructor'], actual: undefined }]],
			['{{a..b}}', { a: { '': { b: 1 } } }, [{ field: ['a', '', 'b'], actual: 1 }]],
		])('splits %j against %j', (template, subject, parts) => {
			expect(splitMessage(template, subject)).toEqual(parts)
		})

		it('holds the value itself, with its key present when nothing is there', () => {
			const list = [1, 2]
			const [held, absent] = splitMessage('{{list}}{{gone}}', { list })
			expect(held).toEqual({ field: ['list'], actual: list })
			expect(isMessageSlot(held) && held.actual === list).toBe(true)
			expect(isMessageSlot(absent)).toBe(true)
		})

		it('reads an input that throws as absent', () => {
			const subject = Object.defineProperty({}, 'a', {
				enumerable: true,
				get() {
					throw new Error('blocked read')
				},
			})
			expect(splitMessage('{{a}}', subject)).toEqual([{ field: ['a'], actual: undefined }])
		})
	})

	describe('projectMessageSlot', () => {
		it.each<[unknown, unknown]>([
			[5, 5],
			[Number.NaN, null],
			[undefined, undefined],
			[1n, undefined],
			[{ a: [Number.NaN, undefined] }, { a: [null, null] }],
		])('projects an actual of %s as %j', (actual, projected) => {
			expect(projectMessageSlot({ field: ['a'], actual })).toEqual({
				field: ['a'],
				actual: projected,
			})
		})

		it('leaves the slot it is given alone, and drops a member its contract does not name', () => {
			const slot = { field: ['a'], actual: Number.NaN, extra: 1 }
			expect(Object.keys(projectMessageSlot(slot))).toEqual(['field', 'actual'])
			expect(slot.actual).toBeNaN()
		})
	})

	describe('findRule', () => {
		it('locates a rule by id', () => {
			const ruleEntry = findRule(gatesPass, 'licensed')
			expect(ruleEntry?.id).toBe('licensed')
		})

		it('returns undefined for a missing rule', () => {
			expect(findRule(gatesPass, 'missing')).toBeUndefined()
		})
	})

	describe('describeMissingReferences', () => {
		it('reports missing pass, non-logical pass, missing rule, and reserved pass id', () => {
			const definition = createQualificationDefinition('bad', 'Bad', [capPass, gatesPass], {
				rulings: [
					createRuling('missing-pass', 'absent', 'licensed', 'restriction'),
					createRuling('quant-pass', 'cap', 'base', 'restriction'),
					createRuling('missing-rule', 'gates', 'absent', 'restriction'),
				],
			})
			const reserved = createQualificationDefinition('reserved', 'Reserved', [
				createQuantitativeDefinition(QUALIFICATION_KEY, 'Reserved', []),
			])
			const errors = describeMissingReferences(definition)
			expect(errors).toContain("Ruling 'missing-pass' references missing pass 'absent'")
			expect(errors).toContain("Ruling 'quant-pass' references non-logical pass 'cap'")
			expect(errors).toContain(
				"Ruling 'missing-rule' references missing rule 'absent' in pass 'gates'",
			)
			expect(describeMissingReferences(reserved)).toContain(
				`Pass id must not equal reserved key '${QUALIFICATION_KEY}'`,
			)
		})
	})

	describe('quantitativeResultToDerivation', () => {
		it('projects a quantitative result into a derivation record', () => {
			const refusals = [{ cause: 'required', factor: 'f' }] as const
			const faults = [{ reason: 'missing', path: 'age', expected: 'number' }] as const
			const derivation = quantitativeResultToDerivation(
				'cap',
				buildQuantitativeAnswer({
					value: 1_010_000,
					success: false,
					trace: ['step'],
					refusals,
					faults,
				}),
			)
			expect(derivation).toEqual({
				id: 'cap',
				value: 1_010_000,
				success: false,
				trace: ['step'],
				refusals,
				faults,
			})
			expect(derivation.refusals).not.toBe(refusals)
			expect(derivation.faults).not.toBe(faults)
		})

		it('says what the answer contradicts, whatever verdict it claims', () => {
			const derivation = quantitativeResultToDerivation(
				'cap',
				buildQuantitativeAnswer({ value: Number.NaN }),
			)
			expect(derivation.success).toBe(false)
			expect(derivation.refusals).toEqual([{ cause: 'malformed', actual: Number.NaN }])
			const silent = quantitativeResultToDerivation(
				'cap',
				buildQuantitativeAnswer({ success: false }),
			)
			expect(silent.refusals).toEqual([{ cause: 'silent' }])
		})
	})

	describe('collectAnswerRefusals', () => {
		it('gives an answer that names itself truly its own refusals, with no path', () => {
			const refusals = [{ cause: 'required', factor: 'f' }] as const
			expect(collectAnswerRefusals(buildQuantitativeAnswer())).toEqual([])
			expect(collectAnswerRefusals(buildLogicalAnswer())).toEqual([])
			expect(collectAnswerRefusals(buildLogicalAnswer({ success: false, refusals }))).toEqual(
				refusals,
			)
		})

		it('adds what the answer contradicts or leaves out', () => {
			const refusals = [{ cause: 'required', factor: 'f' }] as const
			expect(collectAnswerRefusals(buildLogicalAnswer({ refusals }))).toEqual([
				...refusals,
				{ cause: 'malformed' },
			])
			expect(
				collectAnswerRefusals(buildQuantitativeAnswer({ refusals, value: Number.NaN })),
			).toEqual([...refusals, { cause: 'malformed' }, { cause: 'malformed', actual: Number.NaN }])
			expect(collectAnswerRefusals(buildLogicalAnswer({ success: false }))).toEqual([
				{ cause: 'silent' },
			])
		})
	})

	describe('reasonResultToProjection', () => {
		it('projects a quantitative value', () => {
			const projection = reasonResultToProjection(capPass, buildQuantitativeAnswer({ value: 500 }))
			expect(projection).toBe(500)
		})

		it('projects a logical conclusion and merged atom leaves', () => {
			const projection = reasonResultToProjection(
				gatesPass,
				buildLogicalAnswer({
					conclusion: 'met',
					count: 1,
					rules: [{ id: 'licensed', state: 'met', premises: ['met'], checks: [] }],
				}),
			)
			expect(projection).toEqual({ conclusion: true, blocked: true })
		})

		it('returns false for mismatched result shapes', () => {
			expect(
				reasonResultToProjection(capPass, buildLogicalAnswer({ conclusion: 'met', rules: [] })),
			).toBe(false)
		})

		it('never pollutes Object.prototype through hostile conclusion keys', () => {
			const polluted = createLogicalDefinition('pollute', 'Pollute', [
				createRule(
					'proto',
					[createAtom('licensed', 'equals', false)],
					createAtom(['__proto__', 'polluted'], 'equals', true),
				),
			])
			const before = Object.prototype
			reasonResultToProjection(
				polluted,
				buildLogicalAnswer({
					conclusion: 'met',
					count: 1,
					rules: [{ id: 'proto', state: 'met', premises: ['met'], checks: [] }],
				}),
			)
			expect(Object.prototype).toBe(before)
			expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false)
		})

		it('projects only the conclusion when the applied rule id has no entry in definition.rules', () => {
			const projection = reasonResultToProjection(
				gatesPass,
				buildLogicalAnswer({
					conclusion: 'met',
					count: 1,
					rules: [{ id: 'ghost', state: 'met', premises: ['met'], checks: [] }],
				}),
			)
			expect(projection).toEqual({ conclusion: true })
		})

		it('projects frozen symbolic solutions', () => {
			const symbolic = createSymbolicDefinition('sym', 'Symbolic', [
				createEquation('eq1', createVariable('dti'), createConstant(0.35), 'dti'),
			])
			const projection = reasonResultToProjection(
				symbolic,
				buildSymbolicAnswer({ solutions: { dti: 0.35 }, bindings: { income: 100 } }),
			)
			expect(projection).toEqual({ dti: 0.35 })
			expect(Object.isFrozen(projection)).toBe(true)
		})

		it('projects frozen deductive counts, zero-seeded null-prototype predicates, and derived facts', () => {
			const deductive = createDeductiveDefinition(
				'ded',
				'Deductive',
				[createFact('f1', 'human', ['alice'])],
				[
					createDeduction(
						'd1',
						[createFact('p1', 'human', ['?x'])],
						createFact('c1', 'eligible', ['?x']),
					),
					createDeduction(
						'd2',
						[createFact('p2', 'vip', ['?x'])],
						createFact('c2', 'priority', ['?x']),
					),
				],
			)
			const derived = [createFact('c1', 'eligible', ['alice'])]
			const projection = reasonResultToProjection(deductive, buildDeductiveAnswer({ derived }))
			expect(projection).toEqual({
				count: 1,
				predicates: { human: 0, eligible: 1, priority: 0 },
				derived,
			})
			expect(Object.isFrozen(projection)).toBe(true)
			const predicates = Reflect.get(Object(projection), 'predicates')
			expect(Object.isFrozen(predicates)).toBe(true)
			expect(Object.getPrototypeOf(predicates)).toBeNull()
		})

		it('projects false for failed or unread passes and preserves met override over unmet false and pass conclusion precedence', () => {
			const conflictPass = createLogicalDefinition('multi', 'Multi', [
				createRule('first', [createAtom('a', 'equals', 1)], createAtom('flag', 'equals', true)),
				createRule(
					'second',
					[createAtom('b', 'equals', 1)],
					createAtom('flag', 'equals', 'approved'),
				),
				createRule(
					'shadow',
					[createAtom('c', 'equals', 1)],
					createAtom('conclusion', 'equals', true),
				),
			])
			expect(
				reasonResultToProjection(
					gatesPass,
					buildLogicalAnswer({ success: false, conclusion: 'unread', rules: [] }),
				),
			).toBe(false)
			expect(
				reasonResultToProjection(capPass, buildQuantitativeAnswer({ success: false, value: 500 })),
			).toBe(false)
			expect(
				reasonResultToProjection(
					conflictPass,
					buildLogicalAnswer({
						conclusion: 'met',
						rules: [{ id: 'first', state: 'unmet', premises: ['unmet'], checks: [] }],
					}),
				),
			).toEqual({ flag: false, conclusion: true })
			expect(
				reasonResultToProjection(
					conflictPass,
					buildLogicalAnswer({
						conclusion: 'unmet',
						count: 2,
						rules: [
							{ id: 'first', state: 'met', premises: ['met'], checks: [] },
							{ id: 'second', state: 'unmet', premises: ['unmet'], checks: [] },
							{ id: 'shadow', state: 'met', premises: ['met'], checks: [] },
						],
					}),
				),
			).toEqual({ flag: true, conclusion: false })
		})
	})

	describe('mergeQualificationContext / qualificationToRecord', () => {
		it('merges projections and wraps them under the reserved key', () => {
			const merged = mergeQualificationContext({}, 'cap', 500)
			expect(qualificationToRecord(merged)).toEqual({ qualification: { cap: 500 } })
		})

		it('returns a fresh object, leaving the base unmutated, overwriting an existing key', () => {
			const base = { cap: 100 }
			const merged = mergeQualificationContext(base, 'cap', 200)
			expect(merged).not.toBe(base)
			expect(base).toEqual({ cap: 100 })
			expect(merged).toEqual({ cap: 200 })
		})
	})

	describe('assertSubject / hasReservedKey', () => {
		it('throws MISMATCH for a non-record subject', () => {
			expect(() => assertSubject(null)).toThrow(
				expect.objectContaining({ code: 'MISMATCH', name: 'QualifierError' }),
			)
			expect(() => assertSubject('subject')).toThrow(
				expect.objectContaining({ code: 'MISMATCH', name: 'QualifierError' }),
			)
		})

		it('throws MISMATCH when the subject already owns the reserved key', () => {
			expect(hasReservedKey({ id: 'a', qualification: {} })).toBe(true)
			expect(() => assertSubject({ id: 'a', qualification: {} })).toThrow(
				expect.objectContaining({ code: 'MISMATCH', name: 'QualifierError' }),
			)
		})

		it('returns false for a plain subject without a reserved key', () => {
			expect(hasReservedKey({ id: 'a' })).toBe(false)
		})

		it('accepts a valid subject without throwing', () => {
			expect(() => assertSubject({ id: 'a' })).not.toThrow()
		})
	})

	describe('deriveFindingEligibility', () => {
		it('derives global eligibility from unscoped applied findings', () => {
			const findings = [
				buildFinding({
					id: 'a',
					pass: 'gates',
					rule: 'licensed',
					effect: 'referral',
					state: 'met',
				}),
				buildFinding({
					id: 'b',
					pass: 'gates',
					rule: 'blocked',
					effect: 'restriction',
					state: 'met',
				}),
			]
			expect(deriveFindingEligibility(findings)).toBe('ineligible')
		})

		it('ignores scoped findings for global eligibility', () => {
			const findings = [
				buildFinding({
					id: 'wind',
					pass: 'wind',
					rule: 'coastal',
					effect: 'restriction',
					state: 'met',
					scope: 'wind',
				}),
			]
			expect(deriveFindingEligibility(findings)).toBe('eligible')
		})

		it('adds referral when failed is true', () => {
			expect(deriveFindingEligibility([], true)).toBe('referral')
		})
	})

	describe('deriveScopeEligibilities', () => {
		it('groups scoped findings by severity', () => {
			const findings = [
				buildFinding({
					id: 'wind',
					pass: 'wind',
					rule: 'coastal',
					effect: 'restriction',
					state: 'met',
					scope: 'wind',
				}),
				buildFinding({
					id: 'ex',
					pass: 'gates',
					rule: 'vacant',
					effect: 'condition',
					state: 'met',
					scope: 'exWind',
				}),
			]
			expect(deriveScopeEligibilities(findings)).toEqual({
				wind: 'ineligible',
				exWind: 'eligible',
			})
		})

		it('combines two findings in the same scope by severity', () => {
			const findings = [
				buildFinding({
					id: 'wind-a',
					pass: 'wind',
					rule: 'coastal',
					effect: 'condition',
					state: 'met',
					scope: 'wind',
				}),
				buildFinding({
					id: 'wind-b',
					pass: 'wind',
					rule: 'flood',
					effect: 'restriction',
					state: 'met',
					scope: 'wind',
				}),
			]
			expect(deriveScopeEligibilities(findings)).toEqual({ wind: 'ineligible' })
		})

		it('ignores a non-applied finding and an unscoped finding', () => {
			const findings = [
				buildFinding({
					id: 'not-applied',
					pass: 'wind',
					rule: 'coastal',
					effect: 'restriction',
					state: 'unmet',
					scope: 'wind',
				}),
				buildFinding({
					id: 'unscoped',
					pass: 'gates',
					rule: 'licensed',
					effect: 'restriction',
					state: 'met',
				}),
			]
			expect(deriveScopeEligibilities(findings)).toEqual({})
		})
	})

	describe('rulingToFinding', () => {
		const checks = [
			{ check: createCheck('tag', 'any', ['coastal']), state: 'met', actual: 'coastal' },
			{ check: createCheck('age', 'above', 1), state: 'unread', actual: undefined },
		] as const
		const answer = buildLogicalAnswer({
			conclusion: 'met',
			rules: [{ id: 'licensed', state: 'met', premises: ['met'], checks }],
		})

		it("holds a copy of the rule result's own checks, in order", () => {
			const ruling = createRuling('license', 'gates', 'licensed', 'restriction')
			const found = rulingToFinding(ruling, gatesPass, answer, { licensed: false })
			expect(found.state).toBe('met')
			expect(found.checks).toEqual(checks)
			expect(found.checks).not.toBe(checks)
		})

		it('holds no check and reads unread when the rule is absent', () => {
			const ruling = createRuling('missing', 'gates', 'absent', 'restriction')
			const found = rulingToFinding(ruling, gatesPass, answer, { licensed: false })
			expect(found.checks).toEqual([])
			expect(found.state).toBe('unread')
		})

		it('omits scope and message when the ruling lacks them', () => {
			const ruling = createRuling('license', 'gates', 'licensed', 'restriction')
			const found = rulingToFinding(ruling, gatesPass, answer, { licensed: false })
			expect('scope' in found).toBe(false)
			expect('message' in found).toBe(false)
		})

		it('splits the message against the subject the pass read', () => {
			const ruling = createRuling('license', 'gates', 'licensed', 'restriction', {
				message: 'Licensed: {{licensed}}',
			})
			expect(rulingToFinding(ruling, gatesPass, answer, { licensed: false }).message).toEqual([
				'Licensed: ',
				{ field: ['licensed'], actual: false },
			])
		})
	})

	describe('findUnansweredRules', () => {
		const rules = ['a', 'b', 'c'].map((id) =>
			createRule(id, [createAtom('x', 'equals', 1)], createAtom(id, 'equals', true)),
		)
		const pass = createLogicalDefinition('gates', 'Gates', [
			...rules,
			createRule('off', [createAtom('x', 'equals', 1)], createAtom('off', 'equals', true), {
				enabled: false,
			}),
		])

		it('names an unread rule and an omitted enabled one, each once', () => {
			const unread = { id: 'b', state: 'unread', premises: ['unread'], checks: [] } as const
			const met = { id: 'a', state: 'met', premises: ['met'], checks: [] } as const
			expect(
				findUnansweredRules(pass, buildLogicalAnswer({ rules: [met, unread, unread] })),
			).toEqual(['b', 'c'])
		})

		it('names nothing a result answers, and no disabled rule', () => {
			const answered = rules.map(
				({ id }) => ({ id, state: 'unmet', premises: ['unmet'], checks: [] }) as const,
			)
			expect(findUnansweredRules(pass, buildLogicalAnswer({ rules: answered }))).toEqual([])
		})
	})

	describe('collectPassRefusals', () => {
		const pass = createRulePass()
		const fault = { reason: 'missing', path: 'x', expected: 'number' } as const
		const refusal = { cause: 'required', factor: 'f', path: ['inner'] } as const

		it('names nothing for a settled answer, and nothing beside a fault', () => {
			expect(collectPassRefusals(pass, buildLogicalAnswer())).toEqual([])
			expect(collectPassRefusals(capPass, buildQuantitativeAnswer())).toEqual([])
			const faulted = buildLogicalAnswer({ success: false, faults: [fault] })
			expect(collectPassRefusals(pass, faulted)).toEqual([])
		})

		it("nests the engine's own refusals under the pass, and leaves them alone", () => {
			const answer = buildQuantitativeAnswer({ success: false, refusals: [refusal] })
			expect(collectPassRefusals(capPass, answer)).toEqual([
				{ cause: 'required', factor: 'f', path: ['cap', 'inner'] },
			])
			expect(answer.refusals).toEqual([refusal])
		})

		it('keeps what an answer of another reasoning refused beside the contradiction', () => {
			const answer = buildQuantitativeAnswer({ success: false, refusals: [refusal] })
			expect(collectPassRefusals(pass, answer)).toEqual([
				{ cause: 'required', factor: 'f', path: ['gates', 'inner'] },
				{ cause: 'malformed', path: ['gates'] },
			])
		})

		it('names each contradiction of one success', () => {
			const answer = buildLogicalAnswer({ rules: [], faults: [fault] })
			expect(collectPassRefusals(pass, answer)).toEqual([
				{ cause: 'malformed', path: ['gates'] },
				{ cause: 'malformed', path: ['gates'], rule: 'a' },
			])
		})

		it('emits malformed refusals for missing or non-finite symbolic equation targets', () => {
			const symbolic = createSymbolicDefinition('sym', 'Symbolic', [
				createEquation('eq1', createVariable('dti'), createConstant(0.3), 'dti'),
				createEquation('eq2', createVariable('ltv'), createConstant(0.8), 'ltv'),
				createEquation('eq3', createVariable('toString'), createConstant(1), 'toString'),
			])
			const answer = buildSymbolicAnswer({
				solutions: { dti: Number.NaN },
			})
			expect(collectPassRefusals(symbolic, answer)).toEqual([
				{ cause: 'malformed', equation: 'eq1', key: 'dti', path: ['sym'] },
				{ cause: 'malformed', equation: 'eq2', key: 'ltv', path: ['sym'] },
				{ cause: 'malformed', equation: 'eq3', key: 'toString', path: ['sym'] },
			])
		})

		it('rejects non-finite extra symbolic solutions, bindings, and invalid deductive confidences', () => {
			const symbolic = createSymbolicDefinition('sym', 'Symbolic', [
				createEquation('eq1', createVariable('dti'), createConstant(0.3), 'dti'),
			])
			const badSymbolic = buildSymbolicAnswer({
				solutions: { dti: 0.3, bonus: Number.NaN },
				bindings: { income: Number.POSITIVE_INFINITY },
			})
			expect(collectPassRefusals(symbolic, badSymbolic)).toEqual([
				{ cause: 'malformed', key: 'bonus', actual: Number.NaN, path: ['sym'] },
				{ cause: 'malformed', key: 'income', actual: Number.POSITIVE_INFINITY, path: ['sym'] },
			])

			const deductive = createDeductiveDefinition(
				'ded',
				'Deductive',
				[createFact('f0', 'human', ['alice'])],
				[
					createDeduction(
						'd1',
						[createFact('p1', 'human', ['?x'])],
						createFact('c1', 'ok', ['?x']),
					),
				],
			)
			const badDeductive = buildDeductiveAnswer({
				derived: [
					createFact('f1', 'ok', ['alice'], Number.NaN),
					createFact('f2', 'ok', ['bob'], -0.5),
					createFact('f3', 'ok', ['carol'], 1.5),
				],
			})
			expect(collectPassRefusals(deductive, badDeductive)).toEqual([
				{ cause: 'malformed', actual: Number.NaN, path: ['ded'] },
				{ cause: 'malformed', actual: -0.5, path: ['ded'] },
				{ cause: 'malformed', actual: 1.5, path: ['ded'] },
			])
		})

		it('preserves failed engine-authored refusals and non-finite target bindings on symbolic results', () => {
			const symbolic = createSymbolicDefinition('sym', 'Symbolic', [
				createEquation('eq1', createVariable('x'), createConstant(5), 'x'),
			])
			const failedOwnRefusal = buildSymbolicAnswer({
				success: false,
				solutions: {},
				bindings: {},
				refusals: [{ cause: 'malformed', key: 'x' }],
			})
			expect(collectPassRefusals(symbolic, failedOwnRefusal)).toEqual([
				{ cause: 'malformed', key: 'x', path: ['sym'] },
			])

			const badBindingTarget = buildSymbolicAnswer({
				success: true,
				solutions: { x: 5 },
				bindings: { x: Number.NaN },
			})
			expect(collectPassRefusals(symbolic, badBindingTarget)).toEqual([
				{ cause: 'malformed', key: 'x', actual: Number.NaN, path: ['sym'] },
			])
		})
	})

	describe('mapEngineError', () => {
		it('maps ReasonError INVALID to DEFINITION, cause is the original error', () => {
			const original = new ReasonError('INVALID', 'v')
			const mapped = mapEngineError(original, 'p')
			expect(mapped.code).toBe('DEFINITION')
			expect(mapped.context?.cause).toBe(original)
			expect(mapped.context?.pass).toBe('p')
		})

		it('maps ReasonError DESTROYED to DESTROYED', () => {
			const original = new ReasonError('DESTROYED', 'd')
			const mapped = mapEngineError(original, 'p')
			expect(mapped.code).toBe('DESTROYED')
			expect(mapped.context).toEqual({ pass: 'p', cause: original })
		})

		it('maps ReasonError MISSING to ENGINE', () => {
			const mapped = mapEngineError(new ReasonError('MISSING', 'm'), 'p')
			expect(mapped.code).toBe('ENGINE')
		})

		it('maps a plain Error to ENGINE, message contains the original', () => {
			const mapped = mapEngineError(new Error('boom'), 'p')
			expect(mapped.code).toBe('ENGINE')
			expect(mapped.message).toContain('boom')
		})

		it('maps a non-Error throw to ENGINE, message contains the stringified value', () => {
			const mapped = mapEngineError('oops', 'p')
			expect(mapped.code).toBe('ENGINE')
			expect(mapped.message).toContain('oops')
			expect(mapped.context).toEqual({ pass: 'p', cause: 'oops' })
		})
	})

	describe('describeEmptyLogicalPasses', () => {
		it('warns for a logical pass carrying no ruling', () => {
			const definition = createQualificationDefinition('standard', 'Standard', [gatesPass])
			expect(describeEmptyLogicalPasses(definition)).toEqual([
				"Logical pass 'gates' has no rulings",
			])
		})

		it('returns [] when every logical pass has a ruling', () => {
			const definition = createQualificationDefinition('standard', 'Standard', [gatesPass], {
				rulings: [createRuling('license', 'gates', 'licensed', 'restriction')],
			})
			expect(describeEmptyLogicalPasses(definition)).toEqual([])
		})
	})

	describe('describeUnreadDerivations', () => {
		it('returns [] when a quantitative pass is read by a later logical pass', () => {
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 100)]),
			])
			const gates = createLogicalDefinition('gates', 'Gates', [
				createRule(
					'over',
					[createAtom(['qualification', 'cap'], 'above', 50)],
					createAtom('blocked', 'equals', true),
				),
			])
			const definition = createQualificationDefinition('standard', 'Standard', [cap, gates])
			expect(describeUnreadDerivations(definition)).toEqual([])
		})

		it('omits warnings for a quantitative pass read by a later quantitative pass factor field', () => {
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 100)]),
			])
			const excess = createQuantitativeDefinition('excess', 'Excess', [
				createFactorGroup('excess', 'sum', [createFieldFactor('cap', ['qualification', 'cap'])]),
			])
			const definition = createQualificationDefinition('standard', 'Standard', [cap, excess])
			expect(describeUnreadDerivations(definition)).not.toContain(
				"Quantitative pass 'cap' is never read by a later pass",
			)
		})

		it('warns for a trailing quantitative pass read by nobody', () => {
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 100)]),
			])
			const definition = createQualificationDefinition('standard', 'Standard', [cap])
			expect(describeUnreadDerivations(definition)).toEqual([
				"Quantitative pass 'cap' is never read by a later pass",
			])
		})

		it('warns for unread symbolic and deductive passes', () => {
			const sym = createSymbolicDefinition('sym', 'Symbolic', [
				createEquation('eq1', createVariable('dti'), createConstant(0.3), 'dti'),
			])
			const ded = createDeductiveDefinition('ded', 'Deductive', [], [])
			const definition = createQualificationDefinition('standard', 'Standard', [sym, ded])
			expect(describeUnreadDerivations(definition)).toEqual([
				"Symbolic pass 'sym' is never read by a later pass",
				"Deductive pass 'ded' is never read by a later pass",
			])
		})

		it('recognizes three-segment reads, root reads, and later ruling message tokens', () => {
			const sym = createSymbolicDefinition('sym', 'Symbolic', [
				createEquation('eq1', createVariable('dti'), createConstant(0.3), 'dti'),
			])
			const ded = createDeductiveDefinition('ded', 'Deductive', [], [])
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 100)]),
			])
			const readPaths = createLogicalDefinition('gates', 'Gates', [
				createRule(
					'r1',
					[
						createAtom(['qualification', 'sym', 'dti'], 'below', 0.5),
						createAtom(['qualification', 'ded', 'predicates', 'eligible'], 'above', 0),
					],
					createAtom('ok', 'equals', true),
				),
			])
			const deepDef = createQualificationDefinition('deep', 'Deep', [sym, ded, cap, readPaths], {
				rulings: [
					createRuling('r', 'gates', 'r1', 'referral', { message: 'Value {{qualification.cap}}' }),
				],
			})
			expect(describeUnreadDerivations(deepDef)).toEqual([])

			const tokenRead = createLogicalDefinition('token', 'Token', [
				createRule('r2', [createAtom('x', 'above', 0)], createAtom('ok', 'equals', true)),
			])
			const tokenDef = createQualificationDefinition('tok', 'Tok', [sym, tokenRead], {
				rulings: [
					createRuling('r', 'token', 'r2', 'referral', {
						message: 'DTI {{qualification.sym.dti}}',
					}),
				],
			})
			expect(describeUnreadDerivations(tokenDef)).toEqual([])

			const nearMissDef = createQualificationDefinition('miss', 'Miss', [sym, tokenRead], {
				rulings: [
					createRuling('r', 'token', 'r2', 'referral', {
						message: 'Other {{qualification.sym2}}',
					}),
				],
			})
			expect(describeUnreadDerivations(nearMissDef)).toEqual([
				"Symbolic pass 'sym' is never read by a later pass",
			])

			const rootDef = createQualificationDefinition('root', 'Root', [sym, ded, tokenRead], {
				rulings: [
					createRuling('r', 'token', 'r2', 'referral', {
						message: 'All {{qualification}}',
					}),
				],
			})
			expect(describeUnreadDerivations(rootDef)).toEqual([])
		})
	})
})

describe('expandPassFaults', () => {
	const leaf = { reason: 'missing', path: 'age', expected: 'number' } as const
	const read = {
		reason: 'missing',
		path: ['qualification', 'gates', 'ok'],
		expected: 'boolean',
	} as const

	it('replaces a read of an unread pass with what that pass could not read', () => {
		expect(expandPassFaults([read], new Map([['gates', [leaf]]]))).toEqual([leaf])
	})

	it('names one field once, however many passes reached it', () => {
		expect(expandPassFaults([leaf, read], new Map([['gates', [leaf]]]))).toEqual([leaf])
	})

	it('keeps a read of a pass that settled, and any other fault', () => {
		expect(expandPassFaults([read, leaf], new Map())).toEqual([read, leaf])
	})
})

describe('describeUnknownTokens', () => {
	const shape = objectShape({ age: numberShape(), address: objectShape({ city: stringShape() }) })

	it('names a token no field answers, and no more', () => {
		const definition = createQualificationDefinition('d', 'd', [], {
			shape,
			rulings: [
				createRuling('a', 'p', 'r', 'referral', { message: 'Age {{age}} in {{address.city}}' }),
				createRuling('b', 'p', 'r', 'referral', { message: 'Pass {{qualification.p.x}}' }),
				createRuling('c', 'p', 'r', 'referral', { message: 'Bad {{agee}}' }),
			],
		})
		expect(describeUnknownTokens(definition)).toEqual([
			'Ruling \'c\' message reads "agee", and the shape does not declare it',
		])
	})

	it('says nothing with no shape', () => {
		const definition = createQualificationDefinition('d', 'd', [], {
			rulings: [createRuling('c', 'p', 'r', 'referral', { message: 'Bad {{agee}}' })],
		})
		expect(describeUnknownTokens(definition)).toEqual([])
	})
})

describe('findMessageTokens', () => {
	it('finds each token trimmed and in order, repeats included', () => {
		expect(findMessageTokens('Age {{ age }} in {{home.city}}, {{age}}')).toEqual([
			'age',
			'home.city',
			'age',
		])
		expect(findMessageTokens('No tokens')).toEqual([])
		expect(findMessageTokens('{{open')).toEqual([])
	})

	it('trims the white space around a path and keeps the rest of it', () => {
		expect(findMessageTokens('{{\t age \n}}{{ a . b }}')).toEqual(['age', 'a . b'])
	})

	it('reads a token of white space alone as one key, its last character', () => {
		expect(findMessageTokens('{{ }}{{ \t}}{{  }}')).toEqual([' ', '\t', ' '])
		expect(findMessageTokens('{{}}')).toEqual([])
		expect(splitMessage('a {{  }} b {{}}', { ' ': 1 })).toEqual([
			'a ',
			{ field: [' '], actual: 1 },
			' b {{}}',
		])
		expect(splitMessage('{{ }}', {})).toEqual([{ field: [' '], actual: undefined }])
	})

	it('reads the same after the shared pattern has already run', () => {
		expect(splitMessage('{{a}} {{b}}', { a: 1, b: 2 })).toHaveLength(3)
		expect(findMessageTokens('{{a}}')).toEqual(['a'])
		expect(findMessageTokens('{{a}}')).toEqual(['a'])
		expect(splitMessage('{{a}}', { a: 1 })).toEqual([{ field: ['a'], actual: 1 }])
	})

	it('finds the tokens a split makes slots of, in order', () => {
		const template = 'Age {{ age }} in {{home.city}}, {{age}}'
		const slots = splitMessage(template, {}).flatMap((part) =>
			isMessageSlot(part) ? [formatField(part.field)] : [],
		)
		expect(slots).toEqual(findMessageTokens(template))
	})
})

describe('readsProjection', () => {
	it('reads an array path at the reserved key, or at a key the host names', () => {
		expect(readsProjection(['qualification', 'gates', 'ok'])).toBe(true)
		expect(readsProjection(['aggregate', 'count'])).toBe(false)
		expect(readsProjection(['aggregate', 'count'], ['aggregate'])).toBe(true)
		expect(readsProjection(['age'], ['aggregate'])).toBe(false)
	})

	it('reads a plain string as one key, which names no projection', () => {
		expect(readsProjection('qualification')).toBe(false)
		expect(readsProjection('aggregate.count', ['aggregate'])).toBe(false)
		expect(readsProjection([], ['aggregate'])).toBe(false)
	})
})

describe('scanDefinitionShape', () => {
	const shape = objectShape({ age: numberShape() })
	const read = ['aggregate', 'count']
	const refusal = 'Field "aggregate.count" is read, and the shape does not declare it'

	it('refuses a rule reading a projection until the host names it', () => {
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom(read, 'above', 0)], createAtom('ok', 'equals', true)),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], { shape })
		expect(scanDefinitionShape(definition).errors).toEqual([refusal])
		expect(scanDefinitionShape(definition, ['aggregate']).errors).toEqual([])
	})

	it('refuses a factor reading a projection until the host names it', () => {
		const pass = createQuantitativeDefinition('rate', 'Rate', [
			createFactorGroup('g', 'sum', [createFieldFactor('f', read)]),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], { shape })
		expect(scanDefinitionShape(definition).errors).toEqual([refusal])
		expect(scanDefinitionShape(definition, ['aggregate']).errors).toEqual([])
	})

	it('still refuses a plain string that only looks like a projection', () => {
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule(
				'r',
				[createAtom('aggregate.count', 'above', 0)],
				createAtom('ok', 'equals', true),
			),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], { shape })
		expect(scanDefinitionShape(definition, ['aggregate']).errors).toEqual([refusal])
	})

	it('says nothing with no shape, and refuses a shape holding the reserved key', () => {
		expect(scanDefinitionShape(createQualificationDefinition('d', 'd', []))).toEqual({
			errors: [],
			warnings: [],
		})
		const reserved = objectShape({ qualification: numberShape() })
		expect(
			scanDefinitionShape(createQualificationDefinition('d', 'd', [], { shape: reserved })).errors,
		).toEqual(["Shape declares the reserved key 'qualification'"])
	})

	it('scans symbolic equation reads against the shape and accepts deductive passes', () => {
		const symbolic = createSymbolicDefinition(
			'sym',
			'Symbolic',
			[
				createEquation('eq1', createVariable('dti'), createVariable('unknown'), 'dti'),
				createEquation('eq2', createVariable('fixed'), createVariable('solved'), 'solved'),
			],
			{ variables: { fixed: 500 } },
		)
		const deductive = createDeductiveDefinition('ded', 'Deductive', [], [])
		const symShape = objectShape({ solved: numberShape() })
		const scanned = scanDefinitionShape(
			createQualificationDefinition('d', 'd', [symbolic, deductive], { shape: symShape }),
		)
		expect(scanned.errors).toEqual(['Field "unknown" is read, and the shape does not declare it'])
		expect(scanned.warnings).toEqual([])
	})
})

describe('extendQualificationDefinition', () => {
	it('replaces matching passes and rulings in place, appends new ones, omits absent optional keys, and leaves inputs unmutated', () => {
		const baseRuling = createRuling('r1', 'gates', 'licensed', 'restriction')
		const updatedGates = createLogicalDefinition('gates', 'Gates Updated', [])
		const extraPass = createLogicalDefinition('extra', 'Extra', [])
		const origin = Object.freeze(
			createQualificationDefinition('standard', 'Standard', Object.freeze([gatesPass]), {
				description: 'Base qualification',
				rulings: Object.freeze([baseRuling]),
			}),
		)

		const extended = extendQualificationDefinition(origin, {
			name: 'Extended Standard',
			passes: [updatedGates, extraPass],
			rulings: [
				createRuling('r1', 'gates', 'licensed', 'referral', { scope: 'auto' }),
				createRuling('r2', 'extra', 'ok', 'condition'),
			],
		})

		expect(extended.id).toBe('standard')
		expect(extended.name).toBe('Extended Standard')
		expect(extended.description).toBe('Base qualification')
		expect('metadata' in extended).toBe(false)
		expect('shape' in extended).toBe(false)
		expect(extended.passes.map((pass) => pass.id)).toEqual(['gates', 'extra'])
		expect(extended.passes[0]?.name).toBe('Gates Updated')
		expect(extended.rulings?.map((ruling) => [ruling.id, ruling.effect])).toEqual([
			['r1', 'referral'],
			['r2', 'condition'],
		])
		expect(isQualificationDefinition(extended)).toBe(true)
		expect(origin.passes.length).toBe(1)
		expect(origin.rulings?.length).toBe(1)

		const bare = extendQualificationDefinition(
			createQualificationDefinition('bare', 'Bare', [gatesPass]),
			{ description: 'Added description' },
		)
		expect('rulings' in bare).toBe(false)
		expect(isQualificationDefinition(bare)).toBe(true)
	})
})
