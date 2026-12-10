import type { CheckState, QuantitativeResult, ReasonRefusal } from '@orkestrel/reason'
import type { Derivation } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	booleanShape,
	isContractError,
	isString,
	numberShape,
	objectShape,
	optionalShape,
	stringShape,
} from '@orkestrel/contract'
import {
	createQualificationDefinition,
	createQualificationDefinitionContract,
	createQualifier,
	createRuling,
	isQualificationDefinition,
	isQualificationResult,
	isQualifierError,
	projectQualificationResult,
	qualificationResultContract,
	QUALIFICATION_KEY,
	QualifierError,
} from '@src/core'
import {
	createAtom,
	createCheck,
	createCompound,
	createConstant,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createEquation,
	createEvaluator,
	createFact,
	createFactorGroup,
	createFieldFactor,
	createLogicalDefinition,
	createLogicalReasoner,
	createOperation,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createRule,
	createStaticFactor,
	createSymbolicDefinition,
	createSymbolicReasoner,
	createTransform,
	createVariable,
	isReasonValidationResult,
	nestRefusals,
	PROJECTION_NODE_LIMIT,
	projectValue,
} from '@orkestrel/reason'
import { captureError, createRecorder, invokeUnchecked, requireValue } from '@orkestrel/test'
import {
	buildCapExcessGatesDefinition,
	buildConditionDefinition,
	buildContinuingLogicalDefinition,
	buildDottedFieldDefinition,
	buildEvidenceSnapshotDefinition,
	buildGatesDefinition,
	buildLogicalAnswer,
	buildMessageDefinition,
	buildQuantitativeAnswer,
	buildReferralDefinition,
	buildScopedWindDefinition,
	buildSymbolicAnswer,
	createCannedEngine,
	createCountedAnswer,
	createCountingReason,
	createFailingEngine,
	createObservedEngine,
	createRulePass,
	createShiftingAnswer,
	createSubclassArray,
	expectNoForbiddenKeys,
	freezeTree,
	matchesFieldPath,
	runQualification,
} from '../../setup.js'

describe('Qualifier', () => {
	it.each<[string, unknown]>([
		['null', null],
		['undefined', undefined],
		['a symbol', Symbol('definition')],
		['a string', 'definition'],
		['an array', []],
		['an empty record', {}],
		['a numeric id', { id: 1, name: 'Definition', passes: [createRulePass()] }],
		['an empty id', { id: '', name: 'Definition', passes: [createRulePass()] }],
		['a numeric name', { id: 'd', name: 1, passes: [createRulePass()] }],
		['an empty name', { id: 'd', name: '', passes: [createRulePass()] }],
		['null passes', { id: 'd', name: 'Definition', passes: null }],
		['empty passes', { id: 'd', name: 'Definition', passes: [] }],
		['record passes', { id: 'd', name: 'Definition', passes: {} }],
		['a null pass', { id: 'd', name: 'Definition', passes: [null] }],
		[
			'a malformed logical pass',
			{
				id: 'd',
				name: 'Definition',
				passes: [{ id: 'p', name: 'Pass', reasoning: 'logical', rules: null }],
			},
		],
		[
			'a malformed quantitative pass',
			{
				id: 'd',
				name: 'Definition',
				passes: [{ id: 'p', name: 'Pass', reasoning: 'quantitative', groups: null }],
			},
		],
		['null rulings', { id: 'd', name: 'Definition', passes: [createRulePass()], rulings: null }],
		['a null ruling', { id: 'd', name: 'Definition', passes: [createRulePass()], rulings: [null] }],
		['a null shape', { id: 'd', name: 'Definition', passes: [createRulePass()], shape: null }],
		[
			'non-JSON metadata',
			{ id: 'd', name: 'Definition', passes: [createRulePass()], metadata: { value: Number.NaN } },
		],
	])('refuses %s as DEFINITION rather than TypeError with validation off', (_label, definition) => {
		const qualifier = createQualifier({ validate: false })
		const error = captureError(() =>
			invokeUnchecked<unknown>(qualifier, qualifier.qualify, [{ x: 1 }, definition]),
		)
		expect(isQualifierError(error)).toBe(true)
		expect(error).toMatchObject({ code: 'DEFINITION' })
		qualifier.destroy()
	})

	describe('referral finding and message slots', () => {
		it('produces an applied referral finding with its message split and its checks', () => {
			const qualifier = createQualifier()
			const definition = buildReferralDefinition()
			const result = qualifier.qualify({ id: 'risk-1', coastal: true, seats: 10 }, definition)

			const finding = result.findings.find((entry) => entry.id === 'flag-coastal')
			expect(finding).toEqual(
				expect.objectContaining({
					effect: 'referral',
					state: 'met',
					message: ['Coastal surcharge on ', { field: ['seats'], actual: 10 }, ' seats'],
					checks: [{ check: createCheck('coastal', 'equals', true), state: 'met', actual: true }],
				}),
			)
			qualifier.destroy()
		})

		it('holds in each slot the value the pass read, in order (T26)', () => {
			const qualifier = createQualifier()
			const definition = buildMessageDefinition()
			const result = qualifier.qualify({ age: '30', home: { city: 'Austin' } }, definition)
			const [met, unmet] = result.findings

			expect(result.repairs.map((fault) => fault.path)).toEqual([['age']])
			expect(met?.state).toBe('met')
			expect(met?.message).toEqual([
				'Age ',
				{ field: ['age'], actual: 30 },
				', ',
				{ field: ['home', 'city'], actual: 'Austin' },
				': ',
				{ field: ['qualification', 'cap'], actual: 500_000 },
				{ field: ['gone'], actual: undefined },
				{ field: ['age'], actual: 30 },
				'.',
			])
			// The engine read the same fields on its own, so its checks are a second reading.
			for (const check of met?.checks ?? []) {
				const path = isString(check.check.field) ? [check.check.field] : check.check.field
				expect(met?.message).toContainEqual({ field: path, actual: check.actual })
			}
			expect(met?.checks).toHaveLength(3)
			// A message is split whatever its rule's state, and a reader prints a met one alone.
			expect(unmet?.state).toBe('unmet')
			expect(unmet?.message).toEqual([{ field: ['age'], actual: 30 }, ' is a minor'])
			qualifier.destroy()
		})

		it('changes only the slot whose value changed', () => {
			const qualifier = createQualifier()
			const definition = buildMessageDefinition()
			const [first, second] = ['Austin', 'Dallas'].map(
				(city) => qualifier.qualify({ age: 30, home: { city } }, definition).findings[0]?.message,
			)

			expect(second).toHaveLength(first?.length ?? 0)
			expect(
				second?.filter((part, index) => JSON.stringify(part) !== JSON.stringify(first?.[index])),
			).toEqual([{ field: ['home', 'city'], actual: 'Dallas' }])
			qualifier.destroy()
		})
	})

	describe('quantitative pre-pass projection', () => {
		it('lands under qualification, surfaces in derivations, and feeds later logical passes', () => {
			const qualifier = createQualifier()
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 750_000)]),
			])
			const gates = createLogicalDefinition('gates', 'Gates', [
				createRule(
					'cap-check',
					[createAtom(['qualification', 'cap'], 'above', 500_000)],
					createAtom('blocked', 'equals', true),
				),
			])
			const definition = createQualificationDefinition('property', 'Property', [cap, gates], {
				rulings: [
					createRuling('cap', 'gates', 'cap-check', 'restriction', {
						message: 'Cap exceeded',
					}),
				],
			})

			const subject = { id: 'risk-1', total: 1_000_000 }
			const result = qualifier.qualify(subject, definition)

			expect(subject).toEqual({ id: 'risk-1', total: 1_000_000 })
			expect('cap' in subject).toBe(false)
			expect('qualification' in subject).toBe(false)
			expect(result.derivations).toEqual([
				expect.objectContaining({ id: 'cap', value: 750_000, success: true }),
			])
			expect(result.eligibility).toBe('ineligible')
			qualifier.destroy()
		})
	})

	describe('ruling routing and non-applied evidence', () => {
		it('uses the ruling scope and keeps non-applied rulings with what their rules read', () => {
			const qualifier = createQualifier()
			const definition = buildScopedWindDefinition()
			const result = qualifier.qualify({ id: 'risk-1', distance: 5 }, definition)

			const finding = result.findings.find((entry) => entry.id === 'coastal')
			expect(finding).toEqual(
				expect.objectContaining({
					state: 'unmet',
					scope: 'wind',
				}),
			)
			expect(finding?.checks.map((check) => check.actual)).toEqual([5])
			expect(result.eligibility).toBe('eligible')
			qualifier.destroy()
		})
	})

	describe('unscoped effect mapping', () => {
		it('maps restriction, referral, and condition to global eligibility', () => {
			const restriction = buildGatesDefinition()
			const referral = buildReferralDefinition()
			const condition = createQualificationDefinition(
				'condition',
				'Condition',
				[
					createLogicalDefinition('gates', 'Gates', [
						createRule(
							'note',
							[createAtom('note', 'equals', true)],
							createAtom('flagged', 'equals', true),
						),
					]),
				],
				{
					rulings: [
						createRuling('note', 'gates', 'note', 'condition', {
							message: 'Advisory only',
						}),
					],
				},
			)

			const qualifier = createQualifier()
			expect(qualifier.qualify({ id: 'a', licensed: false }, restriction).eligibility).toBe(
				'ineligible',
			)
			expect(qualifier.qualify({ id: 'b', coastal: true, seats: 1 }, referral).eligibility).toBe(
				'referral',
			)
			expect(qualifier.qualify({ id: 'c', note: true }, condition).eligibility).toBe('eligible')
			qualifier.destroy()
		})
	})

	describe('subject safety', () => {
		it('throws MISMATCH for a reserved qualification key and non-record subjects', () => {
			const qualifier = createQualifier()
			const definition = buildGatesDefinition()

			expect(() => qualifier.qualify({ id: 'a', qualification: {} }, definition)).toThrow(
				expect.objectContaining({ code: 'MISMATCH', name: 'QualifierError' }),
			)
			const nonRecord: unknown = 'subject'
			expect(() => Reflect.apply(qualifier.qualify, qualifier, [nonRecord, definition])).toThrow(
				expect.objectContaining({ code: 'MISMATCH', name: 'QualifierError' }),
			)
			expect(() => qualifier.qualify({ id: 'a', [QUALIFICATION_KEY]: {} }, definition)).toThrow(
				expect.objectContaining({ code: 'MISMATCH', name: 'QualifierError' }),
			)

			qualifier.destroy()
		})
	})

	describe('semantic validation', () => {
		const gates = createLogicalDefinition('gates', 'Gates', [
			createRule(
				'licensed',
				[createAtom('licensed', 'equals', false)],
				createAtom('blocked', 'equals', true),
			),
		])
		const cap = createQuantitativeDefinition('cap', 'Cap', [])

		it('reports missing pass, non-logical pass, missing rule, reserved pass id, and duplicate ids', () => {
			const qualifier = createQualifier()
			const definition = createQualificationDefinition('bad', 'Bad', [cap, gates, gates], {
				rulings: [
					createRuling('dup', 'gates', 'licensed', 'restriction'),
					createRuling('dup', 'gates', 'licensed', 'referral'),
					createRuling('missing-pass', 'absent', 'licensed', 'restriction'),
					createRuling('quant-pass', 'cap', 'base', 'restriction'),
					createRuling('missing-rule', 'gates', 'absent', 'restriction'),
				],
			})
			const reserved = createQualificationDefinition('reserved', 'Reserved', [
				createQuantitativeDefinition(QUALIFICATION_KEY, 'Reserved', []),
			])

			const badValidation = qualifier.validate(definition)
			expect(badValidation.valid).toBe(false)
			expect(badValidation.errors).toEqual(
				expect.arrayContaining([
					"Duplicate pass id 'gates'",
					"Duplicate ruling id 'dup'",
					"Ruling 'missing-pass' references missing pass 'absent'",
					"Ruling 'quant-pass' references non-logical pass 'cap'",
					"Ruling 'missing-rule' references missing rule 'absent' in pass 'gates'",
				]),
			)

			const reservedValidation = qualifier.validate(reserved)
			expect(reservedValidation.errors).toContain(
				`Pass id must not equal reserved key '${QUALIFICATION_KEY}'`,
			)

			qualifier.destroy()
		})

		it('throws DEFINITION before the engine runs when validation is enabled', () => {
			const qualifier = createQualifier()
			const definition = createQualificationDefinition('bad', 'Bad', [cap], {
				rulings: [createRuling('missing-pass', 'absent', 'licensed', 'restriction')],
			})

			expect(() => qualifier.qualify({ id: 'a' }, definition)).toThrow(
				expect.objectContaining({
					code: 'DEFINITION',
					context: { definition: 'bad' },
					name: 'QualifierError',
				}),
			)

			qualifier.destroy()
		})

		it('carries no context on a throw with no payload', () => {
			const qualifier = createQualifier()
			qualifier.destroy()

			expect(() => qualifier.qualify({ id: 'a' }, buildGatesDefinition())).toThrow(
				expect.objectContaining({
					code: 'DESTROYED',
					context: undefined,
					name: 'QualifierError',
				}),
			)
		})
	})

	describe('determinism and non-mutation', () => {
		it('returns deep-equal fresh results without mutating the caller subject', () => {
			const qualifier = createQualifier()
			const definition = buildCapExcessGatesDefinition()
			const subject = { id: 'risk-1', total: 1_250_000 }

			const first = qualifier.qualify(subject, definition)
			const second = qualifier.qualify(subject, definition)

			expect(first).toEqual(second)
			expect(first).not.toBe(second)
			expect(first.findings).not.toBe(second.findings)
			expect(first.derivations).not.toBe(second.derivations)
			expect(subject).toEqual({ id: 'risk-1', total: 1_250_000 })
			qualifier.destroy()
		})
	})

	describe('engine ownership and destroy lifecycle', () => {
		it('preserves injected engines, destroys owned engines once, and rejects use after destroy', () => {
			const engine = createReason({
				reasoners: [createQuantitativeReasoner(), createLogicalReasoner()],
				bail: false,
			})
			const injected = createQualifier({ engine })
			injected.destroy()
			expect(() =>
				engine.reason(
					{ id: 'a', total: 1 },
					createQuantitativeDefinition('cap', 'Cap', [
						createFactorGroup('g', 'sum', [createStaticFactor('s', 1)]),
					]),
				),
			).not.toThrow()
			engine.destroy()

			const owned = createQualifier()
			owned.destroy()
			owned.destroy()
			expect(() => owned.qualify({ id: 'a' }, buildGatesDefinition())).toThrow(
				expect.objectContaining({ code: 'DESTROYED', name: 'QualifierError' }),
			)
			expect(() => owned.validate(buildGatesDefinition())).toThrow(
				expect.objectContaining({ code: 'DESTROYED', name: 'QualifierError' }),
			)
		})
	})

	describe('empty definition', () => {
		it('refuses an empty passes array with DEFINITION both with and without validation', () => {
			const definition = createQualificationDefinition('empty', 'Empty', [])
			const qualifier = createQualifier()
			const unchecked = createQualifier({ validate: false })

			expect(isQualificationDefinition(definition)).toBe(false)
			expect(createQualificationDefinitionContract().is(definition)).toBe(false)
			expect(captureError(() => qualifier.qualify({ id: 'risk-1' }, definition))).toMatchObject({
				code: 'DEFINITION',
				context: { definition: 'empty' },
				name: 'QualifierError',
			})
			expect(captureError(() => unchecked.qualify({ id: 'risk-1' }, definition))).toMatchObject({
				code: 'DEFINITION',
				name: 'QualifierError',
			})

			qualifier.destroy()
			unchecked.destroy()
		})
	})

	describe('terminal-global proofs', () => {
		it('stops after an unscoped restriction, continues after referral, and lets later restrictions outrank referral', () => {
			const referralFirst = createLogicalDefinition('referral-gates', 'Referral gates', [
				createRule(
					'roof',
					[createAtom('roof', 'equals', true)],
					createAtom('flagged', 'equals', true),
				),
			])
			const restrictionSecond = createLogicalDefinition('restriction-gates', 'Restriction gates', [
				createRule(
					'frame',
					[createAtom('frame', 'equals', true)],
					createAtom('blocked', 'equals', true),
				),
			])
			const trailing = createQuantitativeDefinition('trailing', 'Trailing', [
				createFactorGroup('value', 'sum', [createStaticFactor('one', 1)]),
			])

			const referralDefinition = createQualificationDefinition(
				'mixed',
				'Mixed',
				[referralFirst, restrictionSecond, trailing],
				{
					rulings: [
						createRuling('roof', 'referral-gates', 'roof', 'referral'),
						createRuling('frame', 'restriction-gates', 'frame', 'restriction'),
					],
				},
			)

			const restrictionFirst = createQualificationDefinition(
				'terminal',
				'Terminal',
				[
					createLogicalDefinition('stop', 'Stop', [
						createRule(
							'stop',
							[createAtom('stop', 'equals', true)],
							createAtom('blocked', 'equals', true),
						),
					]),
					trailing,
				],
				{
					rulings: [createRuling('stop', 'stop', 'stop', 'restriction')],
				},
			)

			const qualifier = createQualifier()
			const referralThenRestriction = qualifier.qualify(
				{ id: 'a', roof: true, frame: true },
				referralDefinition,
			)
			expect(referralThenRestriction.eligibility).toBe('ineligible')
			expect(referralThenRestriction.findings.map((entry) => entry.id)).toEqual(
				expect.arrayContaining(['roof', 'frame']),
			)
			expect(referralThenRestriction.derivations).toHaveLength(0)

			const restrictionStops = qualifier.qualify({ id: 'b', stop: true }, restrictionFirst)
			expect(restrictionStops.eligibility).toBe('ineligible')
			expect(restrictionStops.derivations).toHaveLength(0)

			const referralContinues = qualifier.qualify(
				{ id: 'c', roof: true },
				createQualificationDefinition('continue', 'Continue', [referralFirst, trailing], {
					rulings: [createRuling('roof', 'referral-gates', 'roof', 'referral')],
				}),
			)
			expect(referralContinues.eligibility).toBe('referral')
			expect(referralContinues.derivations).toHaveLength(1)

			qualifier.destroy()
		})
	})

	describe('scoped-only proofs', () => {
		it('keeps global eligibility eligible and scopes independent', () => {
			const wind = createLogicalDefinition('wind', 'Wind', [
				createRule(
					'coastal',
					[createAtom('distance', 'to', 2)],
					createAtom('blocked', 'equals', true),
				),
			])
			const frame = createLogicalDefinition('frame', 'Frame', [
				createRule(
					'frame',
					[createAtom('construction', 'equals', 'Frame')],
					createAtom('blocked', 'equals', true),
				),
			])
			const definition = createQualificationDefinition('property', 'Property', [wind, frame], {
				rulings: [
					createRuling('coastal', 'wind', 'coastal', 'restriction', { scope: 'wind' }),
					createRuling('frame', 'frame', 'frame', 'referral', { scope: 'frame' }),
				],
			})

			const qualifier = createQualifier()
			const result = qualifier.qualify(
				{ id: 'risk-1', distance: 1.5, construction: 'Frame' },
				definition,
			)

			expect(result.eligibility).toBe('eligible')
			expect(result.scopes).toEqual({
				wind: 'ineligible',
				frame: 'referral',
			})
			expect(result.scopes.exWind).toBeUndefined()

			const conditionResult = qualifier.qualify(
				{ id: 'risk-2', vacant: true },
				buildConditionDefinition(),
			)
			expect(conditionResult.eligibility).toBe('eligible')
			expect(conditionResult.scopes.exWind).toBe('eligible')

			qualifier.destroy()
		})
	})

	describe('projection proof', () => {
		it('never projects derived values onto the caller subject root or other pass keys', () => {
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 500_000)]),
			])
			const excess = createQuantitativeDefinition('excess', 'Excess', [
				createFactorGroup('excess', 'sum', [
					createFieldFactor('total', 'total'),
					createFieldFactor('cap', ['qualification', 'cap'], {
						transforms: [createTransform('multiply', -1)],
					}),
				]),
			])
			const definition = createQualificationDefinition('property', 'Property', [cap, excess])
			const subject = { id: 'risk-1', total: 750_000 }

			const qualifier = createQualifier()
			const result = qualifier.qualify(subject, definition)

			expect(subject).toEqual({ id: 'risk-1', total: 750_000 })
			expect('cap' in subject).toBe(false)
			expect('excess' in subject).toBe(false)
			expect('qualification' in subject).toBe(false)
			expect(result.derivations.map((entry) => entry.id)).toEqual(['cap', 'excess'])

			const dotted = buildDottedFieldDefinition()
			const dottedResult = qualifier.qualify(
				{ id: 'risk-2', total: 10, 'qualification.cap': 99 },
				dotted,
			)
			expect(dottedResult.derivations[0]?.value).not.toBe(99)
			qualifier.destroy()
		})
	})

	describe('no amounts or worksheets', () => {
		it('exposes only the qualification result contract', () => {
			const qualifier = createQualifier()
			const result = qualifier.qualify(
				{ id: 'risk-1', total: 1_250_000 },
				buildCapExcessGatesDefinition(),
			)

			expect(Object.keys(result).sort()).toEqual([
				'defaulted',
				'derivations',
				'eligibility',
				'faults',
				'findings',
				'id',
				'name',
				'refusals',
				'repairs',
				'scopes',
				'success',
				'trace',
			])
			expectNoForbiddenKeys(result, (actual) => expect(actual).toBe(false))
			qualifier.destroy()
		})
	})

	describe('evidence-snapshot integrity', () => {
		it('holds the checks each rule read, so a read of its own pass stays unread', () => {
			const qualifier = createQualifier()
			const definition = buildEvidenceSnapshotDefinition()
			const result = qualifier.qualify({ id: 'risk-1' }, definition)

			const earlierFinding = result.findings.find((entry) => entry.id === 'r1-finding')
			const samePassFinding = result.findings.find((entry) => entry.id === 'r2-finding')
			const earlierCheck = earlierFinding?.checks.find((read) =>
				matchesFieldPath(read.check.field, ['qualification', 'p1']),
			)
			const samePassCheck = samePassFinding?.checks.find((read) =>
				matchesFieldPath(read.check.field, ['qualification', 'p2', 'ready']),
			)

			expect(earlierFinding?.state).toBe('met')
			expect(earlierCheck).toEqual(expect.objectContaining({ state: 'met', actual: 42 }))
			expect(result.eligibility).toBe('referral')
			expect(result.success).toBe(false)
			expect(samePassFinding?.state).toBe('unread')
			expect(samePassCheck).toEqual(expect.objectContaining({ state: 'unread', actual: undefined }))
			qualifier.destroy()
		})
	})

	describe('events', () => {
		it('fires derive and finding before qualify and destroy last', () => {
			const order = createRecorder<readonly [string]>()
			const throwing = createRecorder<readonly [string]>()
			const sibling = createRecorder<readonly [string]>()

			const qualifier = createQualifier({
				on: {
					derive: () => order.handler('derive'),
					finding: () => order.handler('finding'),
					qualify: () => order.handler('qualify'),
					destroy: () => order.handler('destroy'),
				},
				error: () => {},
			})

			qualifier.emitter.on('finding', () => {
				throwing.handler('finding')
				throw new Error('finding listener failed')
			})
			qualifier.emitter.on('finding', () => sibling.handler('finding'))
			qualifier.emitter.on('qualify', () => sibling.handler('qualify'))

			const result = qualifier.qualify({ id: 'risk-1', licensed: false }, buildGatesDefinition())
			qualifier.destroy()

			expect(result.eligibility).toBe('ineligible')
			expect(order.calls.map(([event]) => event)).toEqual(['finding', 'qualify', 'destroy'])
			expect(throwing.count).toBe(1)
			expect(sibling.calls.map(([event]) => event)).toEqual(['finding', 'qualify'])
		})

		it('emits derive for quantitative passes before qualify', () => {
			const order = createRecorder<readonly [string]>()
			const qualifier = createQualifier({
				on: {
					derive: () => order.handler('derive'),
					finding: () => order.handler('finding'),
					qualify: () => order.handler('qualify'),
				},
			})

			qualifier.qualify({ id: 'risk-1', total: 1_250_000 }, buildCapExcessGatesDefinition())
			qualifier.destroy()

			expect(order.calls.map(([event]) => event)).toEqual([
				'derive',
				'derive',
				'finding',
				'qualify',
			])
		})
	})

	describe('reentry', () => {
		it('throws DESTROYED when a derive listener destroys the qualifier mid-run', () => {
			const qualifier: ReturnType<typeof createQualifier> = createQualifier({
				on: {
					derive: () => qualifier?.destroy(),
				},
			})
			const definition = buildCapExcessGatesDefinition()

			expect(() => qualifier?.qualify({ id: 'risk-1', total: 1 }, definition)).toThrow(
				expect.objectContaining({ code: 'DESTROYED', name: 'QualifierError' }),
			)
		})

		it('throws DESTROYED when a finding listener destroys the qualifier mid-run', () => {
			const qualifier: ReturnType<typeof createQualifier> = createQualifier({
				on: {
					finding: () => qualifier?.destroy(),
				},
			})
			const definition = buildContinuingLogicalDefinition()

			expect(() => qualifier?.qualify({ id: 'risk-1', flag: true }, definition)).toThrow(
				expect.objectContaining({ code: 'DESTROYED', name: 'QualifierError' }),
			)
		})
	})

	describe('errors', () => {
		it('maps a missing reasoner to DEFINITION when validating, and to ENGINE when not', () => {
			const engine = createReason({
				reasoners: [createQuantitativeReasoner({ evaluator: createEvaluator() })],
				bail: false,
			})
			const qualifier = createQualifier({ engine })
			const unchecked = createQualifier({ engine, validate: false })
			const gates = createLogicalDefinition('gates', 'Gates', [
				createRule(
					'flag',
					[createAtom('flag', 'equals', true)],
					createAtom('noted', 'equals', true),
				),
			])
			const definition = createQualificationDefinition('bad', 'Bad', [gates])

			expect(() => qualifier.qualify({ id: 'x', flag: true }, definition)).toThrow(
				expect.objectContaining({ code: 'DEFINITION', name: 'QualifierError' }),
			)
			expect(() => unchecked.qualify({ id: 'x', flag: true }, definition)).toThrow(
				expect.objectContaining({ code: 'ENGINE', name: 'QualifierError' }),
			)

			engine.destroy()
		})

		it('maps an already-destroyed injected engine to DESTROYED', () => {
			const engine = createReason({
				reasoners: [createQuantitativeReasoner(), createLogicalReasoner()],
				bail: false,
			})
			engine.destroy()
			const qualifier = createQualifier({ engine })

			expect(() => qualifier.qualify({ id: 'x' }, buildGatesDefinition())).toThrow(
				expect.objectContaining({ code: 'DESTROYED', name: 'QualifierError' }),
			)
		})
	})

	describe('fail-closed on operational failure', () => {
		it('stops after the first pass, locates its trace and refusals under the pass id, and reports referral', () => {
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 1)]),
			])
			const excess = createQuantitativeDefinition('excess', 'Excess', [
				createFactorGroup('excess', 'sum', [createStaticFactor('base', 1)]),
			])
			const definition = createQualificationDefinition('property', 'Property', [cap, excess])
			const qualifier = createQualifier({ engine: createFailingEngine() })

			const result = qualifier.qualify({ id: 'risk-1' }, definition)

			expect(result.success).toBe(false)
			expect(result.eligibility).toBe('referral')
			expect(result.trace).toEqual(['cap: engine trace'])
			expect(result.refusals).toEqual([{ cause: 'definition', group: 'limit', path: ['cap'] }])
			// A derivation's refusals are the engine's own, because its id names the pass.
			expect(result.derivations.map((derivation) => [derivation.id, derivation.refusals])).toEqual([
				['cap', [{ cause: 'definition', group: 'limit' }]],
			])

			qualifier.destroy()
		})
	})

	describe('validate — id/name/warnings channel', () => {
		it('reports an empty id and refuses it in qualify and contracts', () => {
			const qualifier = createQualifier()
			const definition = createQualificationDefinition('', 'Standard', [createRulePass()])

			expect(isQualificationDefinition(definition)).toBe(false)
			expect(createQualificationDefinitionContract().is(definition)).toBe(false)
			expect(qualifier.validate(definition).valid).toBe(false)
			expect(qualifier.validate(definition).errors).toContain('Definition id must not be empty')
			expect(captureError(() => qualifier.qualify({ id: 'risk-1' }, definition))).toMatchObject({
				code: 'DEFINITION',
				context: { definition: '' },
				name: 'QualifierError',
			})

			qualifier.destroy()
		})

		it('reports an empty name and refuses it in qualify and contracts', () => {
			const qualifier = createQualifier()
			const definition = createQualificationDefinition('standard', '', [createRulePass()])

			expect(isQualificationDefinition(definition)).toBe(false)
			expect(createQualificationDefinitionContract().is(definition)).toBe(false)
			expect(qualifier.validate(definition).valid).toBe(false)
			expect(qualifier.validate(definition).errors).toContain('Definition name must not be empty')
			expect(captureError(() => qualifier.qualify({ id: 'risk-1' }, definition))).toMatchObject({
				code: 'DEFINITION',
				context: { definition: 'standard' },
				name: 'QualifierError',
			})

			qualifier.destroy()
		})

		it('reports valid with no errors or warnings for a well-formed definition', () => {
			const qualifier = createQualifier()
			const validation = qualifier.validate(buildGatesDefinition())

			expect(validation).toEqual({ valid: true, errors: [], warnings: [] })
			expect(isReasonValidationResult(validation)).toBe(true)

			qualifier.destroy()
		})
	})

	describe('validate — empty passes refused', () => {
		it('reports valid false with an error and refuses qualify', () => {
			const qualifier = createQualifier()
			const definition = createQualificationDefinition('empty', 'Empty', [])

			expect(isQualificationDefinition(definition)).toBe(false)
			expect(createQualificationDefinitionContract().is(definition)).toBe(false)
			expect(qualifier.validate(definition)).toEqual({
				valid: false,
				errors: ['Definition must declare at least one pass'],
				warnings: [],
			})
			expect(captureError(() => qualifier.qualify({ id: 'risk-1' }, definition))).toMatchObject({
				code: 'DEFINITION',
				context: { definition: 'empty' },
				name: 'QualifierError',
			})

			qualifier.destroy()
		})

		it('omits the empty-passes error when passes is not an array or holds an invalid pass', () => {
			const qualifier = createQualifier()
			const nonArray = invokeUnchecked<{ valid: boolean; errors: readonly string[] }>(
				qualifier,
				qualifier.validate,
				[{ id: 'd', name: 'D', passes: null }],
			)
			expect(nonArray.valid).toBe(false)
			expect(nonArray.errors).toEqual(['Definition must have a passes array'])

			const badPass = invokeUnchecked<{ valid: boolean; errors: readonly string[] }>(
				qualifier,
				qualifier.validate,
				[{ id: 'd', name: 'D', passes: [null] }],
			)
			expect(badPass.valid).toBe(false)
			expect(badPass.errors).toEqual(['Pass at index 0 is not a valid qualification pass'])

			qualifier.destroy()
		})
	})

	describe('validate — new warnings', () => {
		it('warns on a logical pass with no rulings', () => {
			const qualifier = createQualifier()
			const gates = createLogicalDefinition('gates', 'Gates', [
				createRule(
					'licensed',
					[createAtom('licensed', 'equals', false)],
					createAtom('blocked', 'equals', true),
				),
			])
			const definition = createQualificationDefinition('standard', 'Standard', [gates])

			const validation = qualifier.validate(definition)
			expect(validation.valid).toBe(true)
			expect(validation.warnings).toContain("Logical pass 'gates' has no rulings")

			qualifier.destroy()
		})

		it('warns on a quantitative pass never read by a later pass', () => {
			const qualifier = createQualifier()
			const cap = createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('limit', 'sum', [createStaticFactor('base', 1)]),
			])
			const definition = createQualificationDefinition('standard', 'Standard', [cap])

			const validation = qualifier.validate(definition)
			expect(validation.valid).toBe(true)
			expect(validation.warnings).toContain("Quantitative pass 'cap' is never read by a later pass")

			qualifier.destroy()
		})
	})

	describe('immutability', () => {
		it('freezes the result and its arrays', () => {
			const qualifier = createQualifier()
			const result = qualifier.qualify({ id: 'risk-1' }, buildGatesDefinition())

			expect(Object.isFrozen(result)).toBe(true)
			expect(Object.isFrozen(result.findings)).toBe(true)
			expect(Object.isFrozen(result.derivations)).toBe(true)
			expect(Object.isFrozen(result.scopes)).toBe(true)
			expect(Object.isFrozen(result.trace)).toBe(true)
			expect(Object.isFrozen(result.refusals)).toBe(true)

			const findings: unknown = result.findings
			expect(() => {
				if (Array.isArray(findings)) findings.push({})
			}).toThrow(TypeError)

			qualifier.destroy()
		})
	})

	describe('error context on QualifierError', () => {
		it('reads each context member off a caught error without narrowing', () => {
			const cause = new Error('engine')
			const definition = new QualifierError('DEFINITION', 'invalid', { definition: 'bad' })
			const engine = new QualifierError('ENGINE', 'failed', { pass: 'gates', cause })

			expect(definition.context?.definition).toBe('bad')
			expect(definition.context?.pass).toBeUndefined()
			expect(engine.context?.pass).toBe('gates')
			expect(engine.context?.cause).toBe(cause)
			expect(new QualifierError('MISMATCH', 'm').context).toBeUndefined()
		})
	})

	describe('isQualifierError guard', () => {
		it('narrows QualifierError and rejects everything else', () => {
			expect(isQualifierError(new QualifierError('MISMATCH', 'm'))).toBe(true)
			expect(isQualifierError(new QualifierError('ENGINE', 'e'))).toBe(true)
			expect(isQualifierError(new Error('x'))).toBe(false)
			expect(isQualifierError(null)).toBe(false)
		})
	})

	describe('destroy emits exactly once', () => {
		it('fires the destroy event exactly once across repeated calls', () => {
			const destroyed = createRecorder<readonly []>()
			const qualifier = createQualifier({ on: { destroy: () => destroyed.handler() } })

			qualifier.destroy()
			qualifier.destroy()

			expect(destroyed.count).toBe(1)
		})
	})
})

describe('Qualifier — refusing what it cannot read', () => {
	const ask = createAtom('credit', 'above', 600)
	const flagged = createAtom('flagged', 'equals', true)
	const blocked = createAtom('blocked', 'equals', true)
	const gates = createLogicalDefinition('gates', 'Gates', [createRule('credit', [ask], flagged)])
	const refer = createRuling('credit', 'gates', 'credit', 'restriction')

	it('returns referral, names the field, and marks the finding unread when a pass is unread', () => {
		const qualifier = createQualifier()
		const definition = createQualificationDefinition('d', 'd', [gates], { rulings: [refer] })
		const result = qualifier.qualify({}, definition)
		expect(result.eligibility).toBe('referral')
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([])
		expect(result.faults).toEqual([{ reason: 'missing', path: 'credit', expected: 'number' }])
		expect(result.findings.map((finding) => finding.state)).toEqual(['unread'])
		qualifier.destroy()
	})

	it('continues past an unread pass so a later restriction outranks its referral', () => {
		const qualifier = createQualifier()
		const later = createLogicalDefinition('later', 'Later', [
			createRule('roof', [createAtom('roof', 'equals', false)], blocked),
		])
		const definition = createQualificationDefinition('d', 'd', [gates, later], {
			rulings: [refer, createRuling('roof', 'later', 'roof', 'restriction')],
		})
		const result = qualifier.qualify({ roof: false }, definition)
		expect(result.eligibility).toBe('ineligible')
		expect(result.success).toBe(false)
		expect(result.faults.map((fault) => fault.path)).toEqual(['credit'])
		qualifier.destroy()
	})

	it('names what an unread pass could not read when a later pass reads its projection', () => {
		const qualifier = createQualifier()
		const later = createLogicalDefinition('later', 'Later', [
			createRule(
				'reads',
				[createAtom(['qualification', 'gates', 'flagged'], 'equals', true)],
				blocked,
			),
		])
		const definition = createQualificationDefinition('d', 'd', [gates, later])
		const result = qualifier.qualify({}, definition)
		expect(result.faults).toEqual([{ reason: 'missing', path: 'credit', expected: 'number' }])
		expect(result.refusals).toEqual([])
		qualifier.destroy()
	})

	it('keeps a derivation fault over an unread pass as it was read', () => {
		const qualifier = createQualifier()
		const score = createQuantitativeDefinition('score', 'Score', [
			createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')]),
		])
		const total = createQuantitativeDefinition('total', 'Total', [
			createFactorGroup('g', 'sum', [createFieldFactor('f', ['qualification', 'score'])]),
		])
		const result = qualifier.qualify({}, createQualificationDefinition('d', 'd', [score, total]))
		expect(result.faults).toEqual([{ reason: 'missing', path: 'points', expected: 'number' }])
		expect(result.derivations.map(({ success, refusals }) => [success, refusals])).toEqual([
			[false, []],
			[false, []],
		])
		expect(result.derivations.map(({ faults }) => faults.map((fault) => fault.path))).toEqual([
			['points'],
			[['qualification', 'score']],
		])
		qualifier.destroy()
	})

	it('projects nothing for a missing quantitative input instead of scoring zero', () => {
		const qualifier = createQualifier()
		const score = createQuantitativeDefinition('score', 'Score', [
			createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')]),
		])
		const denied = createLogicalDefinition('denied', 'Denied', [
			createRule('low', [createAtom(['qualification', 'score'], 'below', 10)], blocked),
		])
		const definition = createQualificationDefinition('d', 'd', [score, denied], {
			rulings: [createRuling('low', 'denied', 'low', 'restriction')],
		})
		const result = qualifier.qualify({}, definition)
		expect(result.eligibility).toBe('referral')
		expect(result.faults).toEqual([{ reason: 'missing', path: 'points', expected: 'number' }])
		qualifier.destroy()
	})

	it('projects false for unfired rules on a settled pass so a later read settles', () => {
		const qualifier = createQualifier()
		const later = createLogicalDefinition('later', 'Later', [
			createRule(
				'clear',
				[createAtom(['qualification', 'gates', 'flagged'], 'equals', false)],
				blocked,
			),
		])
		const definition = createQualificationDefinition('d', 'd', [gates, later], {
			rulings: [createRuling('clear', 'later', 'clear', 'referral')],
		})
		const result = qualifier.qualify({ credit: 100 }, definition)
		expect(result.success).toBe(true)
		expect(result.findings.map((finding) => finding.state)).toEqual(['met'])
		qualifier.destroy()
	})

	it('stops the run on a pass refusal', () => {
		const qualifier = createQualifier({ validate: false })
		const bad = createLogicalDefinition('bad', 'Bad', [
			createRule('reads', [createAtom('derived', 'above', 1)], createAtom('out', 'equals', true)),
			createRule('never', [createAtom('x', 'equals', 2)], createAtom('derived', 'equals', 1)),
		])
		const later = createLogicalDefinition('later', 'Later', [
			createRule('roof', [createAtom('roof', 'equals', false)], blocked),
		])
		const definition = createQualificationDefinition('d', 'd', [bad, later], {
			rulings: [createRuling('roof', 'later', 'roof', 'restriction')],
		})
		const result = qualifier.qualify({ x: 1, roof: false }, definition)
		expect(result.success).toBe(false)
		expect(result.refusals.map(({ cause, path, rule }) => [cause, path, rule])).toEqual([
			['comparison', ['bad'], 'reads'],
		])
		expect(result.eligibility).toBe('referral')
		expect(result.findings).toEqual([])
		qualifier.destroy()
	})
})

describe('Qualifier — checks are what the rule read', () => {
	it('reads the final overlay for a check on a key derived in the same pass', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			createRule('ok', [createAtom('adult', 'equals', true)], createAtom('ok', 'equals', true)),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], {
			rulings: [createRuling('ok', 'gates', 'ok', 'referral')],
		})
		const result = qualifier.qualify({ age: 30 }, definition)
		expect(result.findings[0]?.checks).toEqual([
			{ check: createCheck('adult', 'equals', true), actual: true, state: 'met' },
		])
		qualifier.destroy()
	})

	it('reports unread for a check on an unread input', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('age', 'from', 18)], createAtom('ok', 'equals', true)),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], {
			rulings: [createRuling('r', 'gates', 'r', 'referral')],
		})
		const check = qualifier.qualify({}, definition).findings[0]?.checks[0]
		expect(check?.state).toBe('unread')
		qualifier.destroy()
	})
})

describe('Qualifier — the door', () => {
	const rule = createRule('r', [createAtom('age', 'from', 18)], createAtom('ok', 'equals', true))
	const pass = createLogicalDefinition('gates', 'Gates', [rule])
	const ruling = createRuling('r', 'gates', 'r', 'restriction')
	const shape = objectShape({ age: numberShape(), licensed: optionalShape(booleanShape()) })
	const definition = createQualificationDefinition('d', 'd', [pass], { rulings: [ruling], shape })

	it('returns referral with its faults and runs no pass when the shape refuses the subject', () => {
		const qualifier = createQualifier()
		const result = qualifier.qualify({ age: 30, agee: 1 }, definition)
		expect(result.eligibility).toBe('referral')
		expect(result.success).toBe(false)
		expect(result.faults).toEqual([{ reason: 'extra', path: ['agee'] }])
		expect(result.refusals).toEqual([])
		expect(result.findings).toEqual([])
		qualifier.destroy()
	})

	it('emits no path on a door refusal because no pass ran', () => {
		const qualifier = createQualifier()
		const hostile = Object.defineProperty({}, 'age', {
			enumerable: true,
			get() {
				throw new Error('door getter boom')
			},
		})
		const result = qualifier.qualify(hostile, definition)
		expect(result.eligibility).toBe('referral')
		expect(result.refusals).toEqual([
			{ cause: 'thrown', message: 'compileAuditor: object could not be read' },
		])
		expect(result.faults).toEqual([])
		expect(result.trace).toEqual([])
		qualifier.destroy()
	})

	it('forwards a losslessly repaired subject to passes and reports the repair', () => {
		const qualifier = createQualifier()
		const result = qualifier.qualify({ age: '30' }, definition)
		expect(result.success).toBe(true)
		expect(result.eligibility).toBe('ineligible')
		expect(result.repairs.map((fault) => fault.path)).toEqual([['age']])
		qualifier.destroy()
	})

	it('fills a default through the door and reports it', () => {
		const qualifier = createQualifier()
		const filled = objectShape({
			age: numberShape(),
			licensed: optionalShape(booleanShape(), { default: false }),
		})
		const read = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('licensed', 'equals', false)], createAtom('ok', 'equals', true)),
		])
		const result = qualifier.qualify(
			{ age: 30 },
			createQualificationDefinition('d', 'd', [read], { rulings: [ruling], shape: filled }),
		)
		expect(result.success).toBe(true)
		expect(result.defaulted).toEqual([['licensed']])
		qualifier.destroy()
	})
})

describe('Qualifier — validate reads each pass through the engine', () => {
	const okay = createAtom('ok', 'equals', true)

	it('prefixes a pass validation error with the pass id', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createCompound('and', [])], okay),
		])
		const validation = qualifier.validate(createQualificationDefinition('d', 'd', [pass]))
		expect(validation.errors).toContain('gates: Connective "and" has 0 operands')
		qualifier.destroy()
	})

	it('throws DEFINITION before any pass runs when pass validation fails', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createCompound('not', [])], okay),
		])
		const error = captureError(() =>
			qualifier.qualify({}, createQualificationDefinition('d', 'd', [pass])),
		)
		expect(isQualifierError(error) && error.code).toBe('DEFINITION')
		qualifier.destroy()
	})

	it('rejects a pass that carries its own shape', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition(
			'gates',
			'Gates',
			[createRule('r', [createAtom('a', 'equals', 1)], okay)],
			{ shape: objectShape({ a: numberShape() }) },
		)
		expect(qualifier.validate(createQualificationDefinition('d', 'd', [pass])).errors).toContain(
			"Pass 'gates' may not carry a shape",
		)
		qualifier.destroy()
	})

	it('validates the definition shape and requires every message token to be declared', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('age', 'from', 18)], okay),
		])
		const patterned = createQualificationDefinition('d', 'd', [pass], {
			rulings: [createRuling('r', 'gates', 'r', 'referral', { message: 'Age {{agee}}' })],
			shape: objectShape({ age: numberShape(), code: stringShape({ pattern: /x/ }) }),
		})
		const validation = qualifier.validate(patterned)
		expect(validation.errors).toContain(
			'Field "code" carries a pattern, which does not survive JSON',
		)
		expect(validation.errors).toContain(
			'Ruling \'r\' message reads "agee", and the shape does not declare it',
		)
		qualifier.destroy()
	})

	it('validates each frozen definition once and caches validity by identity', () => {
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('age', 'from', 18)], okay),
		])
		const definition = freezeTree(createQualificationDefinition('d', 'd', [pass]))
		const engine = createCountingReason({ reasoners: [createLogicalReasoner()], bail: false })
		const qualifier = createQualifier({ engine })
		qualifier.qualify({ age: 30 }, definition)
		qualifier.qualify({ age: 40 }, definition)
		expect(engine.validations.count).toBe(1)
		qualifier.destroy()
		engine.destroy()
	})
})

describe('Qualifier — published contracts', () => {
	it('crosses the contract on is for a valid definition', () => {
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('a', 'equals', 1)], createAtom('ok', 'equals', true)),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], {
			rulings: [createRuling('r', 'gates', 'r', 'referral')],
		})
		const contract = createQualificationDefinitionContract()
		expect(contract.is(definition)).toBe(true)
		expect(isQualificationDefinition(definition)).toBe(true)
		expect(contract.is({ ...definition, extra: 1 })).toBe(false)
	})

	it('refuses a malformed nested shape alongside the guard', () => {
		const contract = createQualificationDefinitionContract()
		const definition = createQualificationDefinition('d', 'd', [createRulePass()])
		for (const shape of [42, null, {}, { type: 'nonsense' }]) {
			expect(contract.is({ ...definition, shape })).toBe(false)
			expect(isQualificationDefinition({ ...definition, shape })).toBe(false)
		}
	})

	it('crosses the contract as a projection even over a hostile actual value', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('a', 'above', 1)], createAtom('ok', 'equals', true)),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], {
			rulings: [createRuling('r', 'gates', 'r', 'referral', { message: 'Read {{a}}' })],
		})
		for (const a of [undefined, Number.NaN, 5, 'x', 1n, { b: Number.NaN }]) {
			const result = qualifier.qualify({ a }, definition)
			expect(result.findings[0]?.message).toEqual(['Read ', { field: ['a'], actual: a }])
			expect(qualificationResultContract.audit(projectQualificationResult(result))).toEqual([])
		}
		qualifier.destroy()
	})

	it("projects a slot's and a check's actual on independent budgets", () => {
		const a = Array.from({ length: PROJECTION_NODE_LIMIT + 1 }, () => ({}))
		const cut = projectValue(a)
		expect(cut).not.toEqual(a)
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('a', 'above', 1)], createAtom('ok', 'equals', true)),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], {
			rulings: [createRuling('r', 'gates', 'r', 'referral', { message: '{{a}}{{a}}' })],
		})
		const projected = projectQualificationResult(qualifier.qualify({ a }, definition))
		expect(qualificationResultContract.audit(projected)).toEqual([])
		expect(projected).toMatchObject({
			findings: [
				{
					message: [
						{ field: ['a'], actual: cut },
						{ field: ['a'], actual: cut },
					],
					checks: [{ actual: cut }],
				},
			],
		})
		qualifier.destroy()
	})

	it("projects a refusal's actual on its own budget in the result and derivation", () => {
		const actual = { huge: Array.from({ length: PROJECTION_NODE_LIMIT + 1 }, () => ({})) }
		// Past its own budget an object is null, which no unbounded walk gives.
		const cut = projectValue(actual)
		expect(cut).not.toEqual(actual)
		const refusal = { cause: 'value', factor: 'f', actual } as const
		const answer = buildQuantitativeAnswer({ success: false, refusals: [refusal, refusal] })
		const qualifier = createQualifier({ engine: createCannedEngine(answer), validate: false })
		const pass = createQuantitativeDefinition('score', 'Score', [])
		const result = qualifier.qualify({}, createQualificationDefinition('d', 'd', [pass]))
		const projected = projectQualificationResult(result)
		expect(qualificationResultContract.audit(projected)).toEqual([])
		expect(projected).toMatchObject({
			id: 'd',
			refusals: [
				{ cause: 'value', factor: 'f', path: ['score'], actual: cut },
				{ cause: 'value', factor: 'f', path: ['score'], actual: cut },
			],
			derivations: [{ id: 'score', refusals: [{ actual: cut }, { actual: cut }] }],
			defaulted: [],
		})
		for (const value of [1n, Symbol('x'), Number.NaN, undefined]) {
			const engine = createCannedEngine(
				buildQuantitativeAnswer({ success: false, refusals: [{ cause: 'value', actual: value }] }),
			)
			const odd = createQualifier({ engine, validate: false })
			const read = odd.qualify({}, createQualificationDefinition('d', 'd', [pass]))
			expect(qualificationResultContract.audit(projectQualificationResult(read))).toEqual([])
			odd.destroy()
		}
		qualifier.destroy()
	})
})

describe('Qualifier — what the review broke', () => {
	const okay = createAtom('ok', 'equals', true)

	it('refuses a shape default that attempts to forge the reserved namespace', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('a', [createAtom(['qualification', 'gates', 'ok'], 'equals', true)], okay),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], {
			rulings: [createRuling('a', 'gates', 'a', 'restriction')],
			shape: objectShape({
				age: numberShape(),
				qualification: optionalShape(objectShape({ gates: objectShape({ ok: booleanShape() }) }), {
					default: { gates: { ok: true } },
				}),
			}),
		})
		expect(qualifier.validate(definition).errors).toContain(
			"Shape declares the reserved key 'qualification'",
		)
		expect(captureError(() => qualifier.qualify({ age: 20 }, definition))).toMatchObject({
			code: 'DEFINITION',
		})
		const unchecked = createQualifier({ validate: false })
		expect(captureError(() => unchecked.qualify({ age: 20 }, definition))).toMatchObject({
			code: 'MISMATCH',
		})
		unchecked.destroy()
		qualifier.destroy()
	})

	it.each<[string, unknown, readonly ReasonRefusal[]]>([
		[
			'failed and named nothing',
			buildLogicalAnswer({ success: false }),
			[{ cause: 'silent', path: ['gates'] }],
		],
		[
			'is no reason result',
			{ reasoning: 'logical', success: true },
			[{ cause: 'malformed', path: ['gates'] }],
		],
		[
			'succeeded in another reasoning',
			buildQuantitativeAnswer(),
			[{ cause: 'malformed', path: ['gates'] }],
		],
		[
			'failed in another reasoning and named nothing',
			buildQuantitativeAnswer({ success: false }),
			[{ cause: 'malformed', path: ['gates'] }],
		],
		[
			'succeeded beside a refusal',
			buildLogicalAnswer({ refusals: [{ cause: 'depth', depth: 1, path: ['inner'] }] }),
			[
				{ cause: 'depth', depth: 1, path: ['gates', 'inner'] },
				{ cause: 'malformed', path: ['gates'] },
			],
		],
		[
			'succeeded beside a fault',
			buildLogicalAnswer({ faults: [{ reason: 'missing', path: 'x', expected: 'number' }] }),
			[{ cause: 'malformed', path: ['gates'] }],
		],
		[
			'succeeded beside an unread rule',
			buildLogicalAnswer({
				rules: [{ id: 'a', state: 'unread', premises: ['unread'], checks: [] }],
			}),
			[{ cause: 'malformed', path: ['gates'], rule: 'a' }],
		],
		[
			'succeeded and omitted an enabled rule',
			buildLogicalAnswer({ rules: [] }),
			[{ cause: 'malformed', path: ['gates'], rule: 'a' }],
		],
	])(
		'returns referral and stops the run when an injected engine pass %s',
		(_name, answer, refusals) => {
			const qualifier = createQualifier({ engine: createCannedEngine(answer), validate: false })
			const pass = createRulePass()
			const definition = createQualificationDefinition('d', 'd', [pass, { ...pass, id: 'later' }], {
				rulings: [createRuling('a', 'gates', 'a', 'condition')],
			})
			const result = qualifier.qualify({ x: 1 }, definition)
			expect(result.eligibility).toBe('referral')
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual(refusals)
			expect(result.derivations).toEqual([])
			expect(isQualificationResult(result)).toBe(true)
			qualifier.destroy()
		},
	)

	it.each([Number.NaN, Number.POSITIVE_INFINITY])(
		'returns referral and projects nothing when an injected engine succeeds at %s',
		(value) => {
			const engine = createCannedEngine(buildQuantitativeAnswer({ value }))
			const qualifier = createQualifier({ engine, validate: false })
			const pass = createQuantitativeDefinition('score', 'Score', [])
			const definition = createQualificationDefinition('d', 'd', [pass, { ...pass, id: 'later' }])
			const result = qualifier.qualify({}, definition)
			expect(result.eligibility).toBe('referral')
			expect(result.refusals).toEqual([{ cause: 'malformed', path: ['score'], actual: value }])
			expect(result.derivations.map((derivation) => derivation.id)).toEqual(['score'])
			qualifier.destroy()
		},
	)

	it.each<[string, Partial<QuantitativeResult>, readonly ReasonRefusal[]]>([
		[
			'beside a fault',
			{ faults: [{ reason: 'missing', path: 'x', expected: 'number' }] },
			[{ cause: 'malformed' }],
		],
		[
			'beside a refusal',
			{ refusals: [{ cause: 'required', factor: 'f', path: ['inner'] }] },
			[{ cause: 'required', factor: 'f', path: ['inner'] }, { cause: 'malformed' }],
		],
		['at NaN', { value: Number.NaN }, [{ cause: 'malformed', actual: Number.NaN }]],
		['as a failure that names nothing', { success: false }, [{ cause: 'silent' }]],
		[
			'as a failure that names a fault',
			{ success: false, faults: [{ reason: 'missing', path: 'x', expected: 'number' }] },
			[],
		],
	])('sets the derivation verdict and event from an answer %s', (_name, overrides, refusals) => {
		const derived = createRecorder<[Derivation]>()
		const qualifier = createQualifier({
			engine: createCannedEngine(buildQuantitativeAnswer(overrides)),
			validate: false,
			on: { derive: derived.handler },
		})
		const pass = createQuantitativeDefinition('cap', 'Cap', [])
		const result = qualifier.qualify({}, createQualificationDefinition('d', 'd', [pass]))
		const [derivation] = result.derivations
		expect(derivation?.success).toBe(false)
		expect(derivation?.refusals).toEqual(refusals)
		expect(derivation?.faults).toEqual(overrides.faults ?? [])
		expect(derived.calls).toEqual([[derivation]])
		// The result's are the same refusals, under the pass.
		expect(result.refusals).toEqual(nestRefusals(refusals, 'cap'))
		expect(qualificationResultContract.audit(projectQualificationResult(result))).toEqual([])
		qualifier.destroy()
	})

	it.each(
		[true, false].flatMap((success) =>
			[[], [{ cause: 'depth', depth: 1 }] as const].flatMap((refusals) =>
				[[], [{ reason: 'missing', path: 'x', expected: 'number' }] as const].flatMap((faults) =>
					[1, Number.NaN, Number.NEGATIVE_INFINITY].map((value) => ({
						success,
						refusals,
						faults,
						value,
					})),
				),
			),
		),
	)('aligns the result and derivation success verdict when answered %j', (overrides) => {
		const pass = createQuantitativeDefinition('cap', 'Cap', [])
		const { result } = runQualification({}, createQualificationDefinition('d', 'd', [pass]), {
			engine: createCannedEngine(buildQuantitativeAnswer(overrides)),
		})
		const settled =
			overrides.success &&
			overrides.refusals.length === 0 &&
			overrides.faults.length === 0 &&
			overrides.value === 1
		expect(result.success).toBe(settled)
		expect(result.derivations.map((derivation) => derivation.success)).toEqual([settled])
	})

	it.each<[string, QuantitativeResult, keyof QuantitativeResult, unknown]>([
		['success, then failure', buildQuantitativeAnswer(), 'success', false],
		['failure, then success', buildQuantitativeAnswer({ success: false }), 'success', true],
		['a number, then NaN', buildQuantitativeAnswer(), 'value', Number.NaN],
		['NaN, then a number', buildQuantitativeAnswer({ value: Number.NaN }), 'value', 1],
		['no refusal, then one', buildQuantitativeAnswer(), 'refusals', [{ cause: 'depth' }]],
		[
			'a refusal, then none',
			buildQuantitativeAnswer({ success: false, refusals: [{ cause: 'depth' }] }),
			'refusals',
			[],
		],
		[
			'a fault, then none',
			buildQuantitativeAnswer({
				success: false,
				faults: [{ reason: 'missing', path: 'x', expected: 'number' }],
			}),
			'faults',
			[],
		],
		['its reasoning, then another', buildQuantitativeAnswer(), 'reasoning', 'logical'],
		['a trace, then no list', buildQuantitativeAnswer({ trace: ['a'] }), 'trace', undefined],
	])('reads an answer property once when it shifts from %s', (_name, answer, member, later) => {
		const pass = createQuantitativeDefinition('cap', 'Cap', [])
		const definition = createQualificationDefinition('d', 'd', [pass])
		const { result } = runQualification({}, definition, {
			engine: createCannedEngine(createShiftingAnswer(answer, member, later)),
		})
		const plain = runQualification({}, definition, { engine: createCannedEngine(answer) })
		expect(result).toEqual(plain.result)
	})

	it.each<[string, 'state' | 'id' | 'checks', unknown]>([
		['state', 'state', 'met'],
		['id', 'id', 'other'],
		['checks', 'checks', [{}]],
	])('reads a rule %s once across evaluation', (_name, member, later) => {
		const rule = { id: 'a', state: 'unmet', premises: ['unmet'], checks: [] } as const
		const definition = createQualificationDefinition('d', 'd', [createRulePass()], {
			rulings: [createRuling('a', 'gates', 'a', 'restriction')],
		})
		const answer = buildLogicalAnswer({ rules: [createShiftingAnswer(rule, member, later)] })
		const { result } = runQualification({ x: 1 }, definition, {
			engine: createCannedEngine(answer),
		})
		expect(result.eligibility).toBe('eligible')
		expect(result.findings.map(({ state, checks }) => [state, checks])).toEqual([['unmet', []]])
	})

	it('reads no member of an answer twice', () => {
		const check = {
			check: createCheck(['x', 'y'], 'equals', 1),
			state: 'unmet',
			actual: 2,
		} as const
		const answers = [
			buildQuantitativeAnswer({
				success: false,
				trace: ['a', 'b'],
				refusals: [{ cause: 'required', factor: 'f', path: ['inner'], field: ['x'], actual: {} }],
				faults: [{ reason: 'missing', path: ['x', 'y'], expected: 'number' }],
			}),
			buildLogicalAnswer({
				trace: ['a'],
				rules: [{ id: 'a', state: 'unmet', premises: ['unmet'], checks: [check] }],
			}),
		]
		const passes = [createQuantitativeDefinition('cap', 'Cap', []), createRulePass()]
		for (const [index, answer] of answers.entries()) {
			const pass = requireValue(passes[index])
			const reads = createRecorder<readonly [path: string]>()
			const definition = createQualificationDefinition('d', 'd', [pass], {
				rulings: pass.reasoning === 'logical' ? [createRuling('a', 'gates', 'a', 'referral')] : [],
			})
			const { result } = runQualification({ x: 1 }, definition, {
				engine: createCannedEngine(createCountedAnswer(answer, reads)),
			})
			const plain = runQualification({ x: 1 }, definition, { engine: createCannedEngine(answer) })
			expect(result).toEqual(plain.result)
			// A carried value is the engine's own, and the guard alone reads what no verdict does.
			const paths = reads.calls
				.map(([path]) => path)
				.filter((path) => !/^\.(?:groups|repairs|defaulted)\.|\.actual\./.test(path))
			expect(paths).toContain('.success')
			expect(paths.filter((path, at) => paths.indexOf(path) !== at)).toEqual([])
		}
	})

	it('marks an answer as malformed whenever reading any member throws', () => {
		const members = ['reasoning', 'success', 'trace', 'refusals', 'faults', 'value'] as const
		for (const member of members) {
			const answer = Object.defineProperty({ ...buildQuantitativeAnswer() }, member, {
				get() {
					throw new Error('blocked read')
				},
			})
			const pass = createQuantitativeDefinition('cap', 'Cap', [])
			const { result } = runQualification({}, createQualificationDefinition('d', 'd', [pass]), {
				engine: createCannedEngine(answer),
			})
			expect(result.refusals).toEqual([{ cause: 'malformed', path: ['cap'] }])
		}
	})

	it('preserves accessor values from an answer of class instances', () => {
		const refusal = new (class {
			get cause() {
				return 'required' as const
			}
			get factor() {
				return 'f'
			}
		})()
		const answer = buildQuantitativeAnswer({ success: false, refusals: [refusal] })
		const pass = createQuantitativeDefinition('cap', 'Cap', [])
		const { result } = runQualification({}, createQualificationDefinition('d', 'd', [pass]), {
			engine: createCannedEngine(answer),
		})
		expect(result.refusals).toEqual([{ cause: 'required', factor: 'f', path: ['cap'] }])
		expect(result.derivations[0]?.refusals).toEqual([{ cause: 'required', factor: 'f' }])
	})

	it('isolates the result when the engine mutates its answer afterward', () => {
		const refusals: ReasonRefusal[] = [{ cause: 'depth', depth: 1 }]
		const trace = ['a']
		const answer = buildQuantitativeAnswer({ success: false, refusals, trace })
		const pass = createQuantitativeDefinition('cap', 'Cap', [])
		const { result } = runQualification({}, createQualificationDefinition('d', 'd', [pass]), {
			engine: createCannedEngine(answer),
		})
		Object.assign(requireValue(refusals[0]), { cause: 'thrown' })
		refusals.push({ cause: 'silent' })
		trace.push('b')
		expect(result.refusals).toEqual([{ cause: 'depth', depth: 1, path: ['cap'] }])
		expect(result.derivations[0]).toMatchObject({
			trace: ['a'],
			refusals: [{ cause: 'depth', depth: 1 }],
		})
	})

	it.each<[string, ReadonlyArray<readonly [id: string, state: CheckState]>, readonly string[]]>([
		[
			'unmet, then met',
			[
				['a', 'unmet'],
				['a', 'met'],
			],
			['a'],
		],
		[
			'met, then unmet',
			[
				['a', 'met'],
				['a', 'unmet'],
			],
			['a'],
		],
		[
			'identically met',
			[
				['a', 'met'],
				['a', 'met'],
			],
			['a'],
		],
		[
			'identically unmet',
			[
				['a', 'unmet'],
				['a', 'unmet'],
			],
			['a'],
		],
		[
			'three times',
			[
				['a', 'unmet'],
				['a', 'met'],
				['a', 'unmet'],
			],
			['a'],
		],
		[
			'unread, then met',
			[
				['a', 'unread'],
				['a', 'met'],
			],
			['a'],
		],
		[
			'beside another it repeats',
			[
				['b', 'met'],
				['a', 'met'],
				['b', 'met'],
				['a', 'met'],
			],
			['b', 'a'],
		],
	])(
		'marks an answer listing one rule %s as malformed and leaves both entries unanswered',
		(_name, entries, repeated) => {
			const rules = entries.map(([id, state]) => {
				const check = { check: createCheck('x', 'equals', 1), state, actual: 1 }
				return { id, state, premises: [state], checks: [check] }
			})
			const definition = createQualificationDefinition('d', 'd', [createRulePass()], {
				rulings: [
					createRuling('a', 'gates', 'a', 'restriction'),
					createRuling('s', 'gates', 'a', 'restriction', { scope: 'wind' }),
				],
			})
			const refused = repeated.map((rule) => ({ cause: 'malformed', path: ['gates'], rule }))
			const claims = [
				[{}, []],
				[
					{ success: false, refusals: [{ cause: 'depth', depth: 1 }] },
					[{ cause: 'depth', depth: 1, path: ['gates'] }],
				],
			] as const
			for (const [overrides, own] of claims) {
				const answer = buildLogicalAnswer({ ...overrides, rules })
				const { result } = runQualification({ x: 1 }, definition, {
					engine: createCannedEngine(answer),
				})
				expect(result.success).toBe(false)
				expect(result.eligibility).toBe('referral')
				expect(result.scopes).toEqual({})
				expect(result.refusals).toEqual([...own, ...refused])
				expect(result.findings.map(({ state, checks }) => [state, checks])).toEqual([
					['unread', []],
					['unread', []],
				])
			}
		},
	)

	it('marks a repeated authored rule id as malformed when validation is skipped', () => {
		const [rule] = createRulePass().rules
		const pass = { ...createRulePass(), rules: [requireValue(rule), requireValue(rule)] }
		const { result } = runQualification({ x: 1 }, createQualificationDefinition('d', 'd', [pass]))
		expect(result.eligibility).toBe('referral')
		expect(result.refusals).toContainEqual({ cause: 'malformed', path: ['gates'], rule: 'a' })
	})

	it('keeps unread or omitted rules without adding another refusal on a failed answer', () => {
		const refusal = { cause: 'supplied', key: 'x' } as const
		const engine = createCannedEngine(
			buildLogicalAnswer({ success: false, rules: [], refusals: [refusal] }),
		)
		const qualifier = createQualifier({ engine, validate: false })
		const result = qualifier.qualify(
			{ x: 1 },
			createQualificationDefinition('d', 'd', [createRulePass()]),
		)
		expect(result.refusals).toEqual([{ ...refusal, path: ['gates'] }])
		qualifier.destroy()
	})

	it('traces a chain of unread passes back to the missing input that started it', () => {
		const qualifier = createQualifier()
		const first = createLogicalDefinition('a', 'A', [
			createRule('r', [createAtom('age', 'above', 1)], okay),
		])
		const second = createLogicalDefinition('b', 'B', [
			createRule('r', [createAtom(['qualification', 'a', 'ok'], 'equals', true)], okay),
		])
		const third = createLogicalDefinition('c', 'C', [
			createRule('r', [createAtom(['qualification', 'b', 'ok'], 'equals', true)], okay),
		])
		const result = qualifier.qualify(
			{},
			createQualificationDefinition('d', 'd', [first, second, third]),
		)
		expect(result.faults).toEqual([{ reason: 'missing', path: 'age', expected: 'number' }])
		expect(result.refusals).toEqual([])
		qualifier.destroy()
	})

	it('treats a pass id holding a dot as one id', () => {
		const qualifier = createQualifier()
		const first = createLogicalDefinition('a.b', 'A', [
			createRule('r', [createAtom('age', 'above', 1)], okay),
		])
		const second = createLogicalDefinition('c', 'C', [
			createRule('r', [createAtom(['qualification', 'a.b', 'ok'], 'equals', true)], okay),
		])
		const result = qualifier.qualify({}, createQualificationDefinition('d', 'd', [first, second]))
		expect(result.faults.map((fault) => fault.path)).toEqual(['age'])
		qualifier.destroy()
	})

	it.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'])(
		'resolves a scope named %s like any other',
		(scope) => {
			const qualifier = createQualifier()
			const pass = createLogicalDefinition('gates', 'Gates', [
				createRule('a', [createAtom('x', 'equals', 1)], okay),
			])
			const result = qualifier.qualify(
				{ x: 1 },
				createQualificationDefinition('d', 'd', [pass], {
					rulings: [createRuling('a', 'gates', 'a', 'restriction', { scope })],
				}),
			)
			expect(Object.hasOwn(result.scopes, scope)).toBe(true)
			expect(result.scopes[scope]).toBe('ineligible')
			qualifier.destroy()
		},
	)

	it("forbids a rule from concluding the projection's own conclusion key", () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('x', 'equals', 1)], createAtom('conclusion', 'equals', true)),
		])
		expect(qualifier.validate(createQualificationDefinition('d', 'd', [pass])).errors).toContain(
			"Rule 'r' in pass 'gates' concludes the reserved key 'conclusion'",
		)
		qualifier.destroy()
	})

	it('projects a conclusion key named __proto__ as its own data', () => {
		const qualifier = createQualifier()
		const first = createLogicalDefinition('g', 'G', [
			createRule('r', [createAtom('x', 'equals', 1)], createAtom('__proto__', 'equals', true)),
		])
		const second = createLogicalDefinition('h', 'H', [
			createRule('r', [createAtom(['qualification', 'g', '__proto__'], 'equals', true)], okay),
		])
		const result = qualifier.qualify(
			{ x: 1 },
			createQualificationDefinition('d', 'd', [first, second]),
		)
		expect(result.refusals).toEqual([])
		expect(result.faults).toEqual([])
		qualifier.destroy()
	})

	it('reports findings of a refused pass as unread rather than unmet', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('a', [createAtom('x', 'equals', 1)], createAtom('x2', 'equals', true)),
		])
		const result = qualifier.qualify(
			{ x: 1, x2: true },
			createQualificationDefinition('d', 'd', [pass], {
				rulings: [createRuling('a', 'gates', 'a', 'referral')],
			}),
		)
		expect(result.findings.map(({ state, checks }) => [state, checks])).toEqual([['unread', []]])
		qualifier.destroy()
	})

	it('reports a disabled rule as unmet rather than unread', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('a', [createAtom('x', 'equals', 1)], okay, { enabled: false }),
			createRule('b', [createAtom('x', 'equals', 1)], createAtom('other', 'equals', true)),
		])
		const result = qualifier.qualify(
			{ x: 1 },
			createQualificationDefinition('d', 'd', [pass], {
				rulings: [createRuling('a', 'gates', 'a', 'restriction')],
			}),
		)
		expect(result.findings.map(({ state, checks }) => [state, checks])).toEqual([['unmet', []]])
		expect(result.success).toBe(true)
		qualifier.destroy()
	})

	it.each<[string, unknown]>([
		['null', null],
		['an empty record', {}],
		['an empty id', { id: '', name: 'd', passes: [createRulePass()] }],
		['an empty name', { id: 'd', name: '', passes: [createRulePass()] }],
		['null passes', { id: 'd', name: 'd', passes: null }],
		['empty passes', { id: 'd', name: 'd', passes: [] }],
		['a null pass', { id: 'd', name: 'd', passes: [null] }],
		['null rulings', { id: 'd', name: 'd', passes: [createRulePass()], rulings: null }],
		['a null ruling', { id: 'd', name: 'd', passes: [createRulePass()], rulings: [null] }],
		['a null shape', { id: 'd', name: 'd', passes: [createRulePass()], shape: null }],
		[
			'metadata that is no JSON',
			{ id: 'd', name: 'd', passes: [createRulePass()], metadata: { a: Number.NaN } },
		],
	])(
		'refuses %s in validate and qualify with a coded error rather than a TypeError',
		(_name, junk) => {
			const qualifier = createQualifier()
			const validation = invokeUnchecked<{ valid: boolean }>(qualifier, qualifier.validate, [junk])
			expect(validation.valid).toBe(false)
			const error = captureError(() =>
				invokeUnchecked<unknown>(qualifier, qualifier.qualify, [{ x: 1 }, junk]),
			)
			expect(isQualifierError(error)).toBe(true)
			qualifier.destroy()
		},
	)

	it('validates each pass against the shape while ignoring projections and conclusions', () => {
		const qualifier = createQualifier()
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('a', [createAtom('agee', 'above', 1)], okay),
			createRule('b', [createAtom('ok', 'equals', true)], createAtom('z', 'equals', true)),
			createRule(
				'c',
				[createAtom(['qualification', 'gates', 'ok'], 'equals', true)],
				createAtom('y', 'equals', true),
			),
		])
		const definition = createQualificationDefinition('d', 'd', [pass], {
			shape: objectShape({ age: numberShape() }),
		})
		const errors = qualifier.validate(definition).errors
		expect(errors).toContain('Field "agee" is read, and the shape does not declare it')
		expect(errors.filter((error) => error.startsWith('Field "'))).toHaveLength(1)
		qualifier.destroy()
	})

	it('freezes the result all the way through its channels', () => {
		const qualifier = createQualifier()
		const shape = objectShape({ age: numberShape() })
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('age', 'from', 18)], okay),
		])
		const result = qualifier.qualify(
			{ age: '30' },
			createQualificationDefinition('d', 'd', [pass], { shape }),
		)
		expect(Object.isFrozen(result.repairs)).toBe(true)
		expect(Object.isFrozen(result.defaulted)).toBe(true)
		expect(Object.isFrozen(result.faults)).toBe(true)
		qualifier.destroy()
	})

	it('qualifies all four reasoning passes end to end with zero-seeded deductive predicates', () => {
		const qualifier = createQualifier()
		const cap = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('limit', 'sum', [createFieldFactor('base', 'total', { weight: 0.5 })]),
		])
		const sym = createSymbolicDefinition('sym', 'DTI', [
			createEquation(
				'eq1',
				createVariable('dti'),
				createOperation('divide', createVariable('debt'), createVariable('income')),
				'dti',
			),
		])
		const ded = createDeductiveDefinition(
			'ded',
			'Eligibility facts',
			[createFact('f1', 'tierRule', ['gold'])],
			[
				createDeduction(
					'd1',
					[createFact('p1', 'has', ['tier', '?x']), createFact('p2', 'tierRule', ['?x'])],
					createFact('c1', 'eligible', ['?x']),
				),
				createDeduction(
					'd2',
					[createFact('p3', 'has', ['vip', true])],
					createFact('c2', 'vip', ['applicant']),
				),
			],
		)
		const gates = createLogicalDefinition('gates', 'Gates', [
			createRule(
				'qualified',
				[
					createAtom(['qualification', 'cap'], 'from', 400_000),
					createAtom(['qualification', 'sym', 'dti'], 'below', 0.4),
					createAtom(['qualification', 'ded', 'predicates', 'eligible'], 'above', 0),
				],
				createAtom('ok', 'equals', true),
			),
			createRule(
				'vip-check',
				[createAtom(['qualification', 'ded', 'predicates', 'vip'], 'above', 0)],
				createAtom('vip', 'equals', true),
			),
		])
		const definition = createQualificationDefinition('full', 'Full', [cap, sym, ded, gates], {
			rulings: [
				createRuling('q', 'gates', 'qualified', 'referral', {
					message: 'DTI {{qualification.sym.dti}} count {{qualification.ded.count}}',
				}),
				createRuling('v', 'gates', 'vip-check', 'restriction'),
			],
		})
		expect(qualifier.validate(definition)).toEqual({ valid: true, errors: [], warnings: [] })
		const result = qualifier.qualify(
			{ total: 1_000_000, debt: 300, income: 1000, tier: 'gold' },
			definition,
		)
		expect(result.success).toBe(true)
		expect(result.faults).toEqual([])
		expect(result.eligibility).toBe('referral')
		expect(result.derivations.map((derivation) => derivation.value)).toEqual([500_000])
		expect(result.findings[0]?.state).toBe('met')
		expect(result.findings[0]?.message).toEqual([
			'DTI ',
			{ field: ['qualification', 'sym', 'dti'], actual: 0.3 },
			' count ',
			{ field: ['qualification', 'ded', 'count'], actual: 1 },
		])
		expect(result.findings[1]?.state).toBe('unmet')
		expect(result.findings[1]?.checks[0]?.actual).toBe(0)
		qualifier.destroy()
	})

	it('refuses a foreign symbolic engine omitting or non-finiting an equation target', () => {
		const sym = createSymbolicDefinition('sym', 'Sym', [
			createEquation('eq1', createVariable('dti'), createConstant(0.3), 'dti'),
		])
		const definition = createQualificationDefinition('d', 'd', [sym])
		for (const solutions of [{}, { dti: Number.POSITIVE_INFINITY }]) {
			const qualifier = createQualifier({
				engine: createCannedEngine(buildSymbolicAnswer({ solutions })),
				validate: false,
			})
			const result = qualifier.qualify({}, definition)
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual([
				{ cause: 'malformed', equation: 'eq1', key: 'dti', path: ['sym'] },
			])
			qualifier.destroy()
		}
	})

	it.each<[string, unknown]>([
		['an unknown key', { bogus: 1 }],
		['a non-boolean trace', { trace: 'no' }],
		['a non-boolean validate', { validate: 1 }],
		['an invalid engine', { engine: {} }],
		['a non-object option value', 123],
	])('rejects %s in options with ContractError', (_name, invalid) => {
		const error = captureError(() => invokeUnchecked<unknown>(null, createQualifier, [invalid]))
		expect(isContractError(error)).toBe(true)
	})

	it('clears owned and foreign trace channels when trace is false after validating foreign results', () => {
		const cap = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('limit', 'sum', [createStaticFactor('base', 500)]),
		])
		const owned = createQualifier({ trace: false })
		const ownedDerive = createRecorder<readonly [Derivation]>()
		owned.emitter.on('derive', ownedDerive.handler)
		const ownedResult = owned.qualify({}, createQualificationDefinition('d', 'd', [cap]))
		expect(ownedResult.trace).toEqual([])
		expect(ownedResult.derivations[0]?.trace).toEqual([])
		expect(ownedDerive.calls[0]?.[0].trace).toEqual([])
		owned.destroy()

		const foreignDerive = createRecorder<readonly [Derivation]>()
		const foreign = createQualifier({
			engine: createCannedEngine(buildQuantitativeAnswer({ value: 250, trace: ['secret: step'] })),
			validate: false,
			trace: false,
			on: { derive: foreignDerive.handler },
		})
		const foreignResult = foreign.qualify({}, createQualificationDefinition('d', 'd', [cap]))
		expect(foreignResult.trace).toEqual([])
		expect(foreignResult.derivations[0]?.trace).toEqual([])
		expect(foreignDerive.calls[0]?.[0].trace).toEqual([])
		foreign.destroy()

		const badTrace = createQualifier({
			engine: createCannedEngine({ ...buildQuantitativeAnswer(), trace: [123] }),
			validate: false,
			trace: false,
		})
		const refused = badTrace.qualify({}, createQualificationDefinition('d', 'd', [cap]))
		expect(refused.success).toBe(false)
		expect(refused.refusals).toEqual([{ cause: 'malformed', path: ['cap'] }])
		badTrace.destroy()

		const badValue = createQualifier({
			engine: createCannedEngine(
				buildQuantitativeAnswer({ value: Number.NaN, trace: ['secret: nan'] }),
			),
			validate: false,
			trace: false,
		})
		const malformedValue = badValue.qualify({}, createQualificationDefinition('d', 'd', [cap]))
		expect(malformedValue.success).toBe(false)
		expect(malformedValue.trace).toEqual([])
		expect(malformedValue.derivations[0]?.trace).toEqual([])
		expect(malformedValue.refusals).toEqual([
			{ cause: 'malformed', actual: Number.NaN, path: ['cap'] },
		])
		badValue.destroy()
	})

	it('matches unpruned foreign execution across all four reasonings and keeps ruling token targets live', () => {
		const cap = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('limit', 'sum', [createStaticFactor('base', 500)]),
		])
		const sym = createSymbolicDefinition('sym', 'Sym', [
			createEquation('eq1', createVariable('dti'), createConstant(0.3), 'dti'),
		])
		const ded = createDeductiveDefinition(
			'ded',
			'Ded',
			[createFact('f1', 'a', ['x'])],
			[createDeduction('d1', [createFact('p1', 'a', ['?v'])], createFact('c1', 'b', ['?v']))],
		)
		const gate1 = createLogicalDefinition('gate1', 'Gate 1', [
			createRule('r1', [createAtom('x', 'above', 0)], createAtom('ok1', 'equals', true)),
		])
		const gate2 = createLogicalDefinition('gate2', 'Gate 2', [
			createRule('r2', [createAtom('x', 'above', 0)], createAtom('ok2', 'equals', true)),
		])
		const definition = createQualificationDefinition('d', 'd', [cap, sym, ded, gate1, gate2], {
			rulings: [
				createRuling('f1', 'gate1', 'r1', 'referral', { message: 'Cap {{qualification.cap}}' }),
				createRuling('f2', 'gate2', 'r2', 'referral', {
					message: 'DTI {{qualification.sym.dti}} Pred {{qualification.ded.predicates.b}}',
				}),
			],
		})
		const owned = createQualifier()
		const borrowed = createQualifier({
			engine: createReason({
				reasoners: [
					createQuantitativeReasoner(),
					createLogicalReasoner(),
					createSymbolicReasoner(),
					createDeductiveReasoner(),
				],
				bail: false,
			}),
		})
		expect(owned.qualify({ x: 1 }, definition)).toEqual(borrowed.qualify({ x: 1 }, definition))
		owned.destroy()
		borrowed.destroy()
	})

	it('retains all earlier projections when a later pass reads root qualification', () => {
		const cap = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('limit', 'sum', [createStaticFactor('base', 500)]),
		])
		const sym = createSymbolicDefinition('sym', 'Sym', [
			createEquation('eq1', createVariable('dti'), createConstant(0.3), 'dti'),
		])
		const gate = createLogicalDefinition('gate', 'Gate', [
			createRule(
				'r1',
				[createAtom(['qualification'], 'not', null)],
				createAtom('ok', 'equals', true),
			),
		])
		const definition = createQualificationDefinition('root', 'Root', [cap, sym, gate], {
			rulings: [createRuling('r', 'gate', 'r1', 'referral', { message: 'All {{qualification}}' })],
		})
		const qualifier = createQualifier()
		const result = qualifier.qualify({}, definition)
		expect(result.findings[0]?.message).toEqual([
			'All ',
			{ field: ['qualification'], actual: { cap: 500, sym: { dti: 0.3 } } },
		])
		qualifier.destroy()
	})

	it('keeps earlier projections when the engine is borrowed', () => {
		const observed = createObservedEngine({
			reasoners: [createQuantitativeReasoner(), createLogicalReasoner()],
			bail: false,
		})
		const cap = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('limit', 'sum', [createStaticFactor('base', 100)]),
		])
		const mid = createLogicalDefinition('mid', 'Mid', [
			createRule('r1', [createAtom('x', 'above', 0)], createAtom('m', 'equals', true)),
		])
		const trailing = createLogicalDefinition('trailing', 'Trailing', [
			createRule('r2', [createAtom('x', 'above', 0)], createAtom('t', 'equals', true)),
		])
		const qualifier = createQualifier({ engine: observed.engine, validate: false })
		qualifier.qualify({ x: 1 }, createQualificationDefinition('d', 'd', [cap, mid, trailing]))
		expect(Reflect.get(observed.subjects.calls[1]?.[0] ?? {}, QUALIFICATION_KEY)).toEqual({
			cap: 100,
		})
		expect(Reflect.get(observed.subjects.calls[2]?.[0] ?? {}, QUALIFICATION_KEY)).toEqual({
			cap: 100,
			mid: { m: true, conclusion: true },
		})
		qualifier.destroy()
	})

	it('caches validation and plans for deeply frozen definitions only while rejecting subclass arrays from cache', () => {
		const counting = createCountingReason({
			reasoners: [createQuantitativeReasoner(), createLogicalReasoner()],
			bail: false,
		})
		const qualifier = createQualifier({ engine: counting })
		const pass = createRulePass()
		const frozen = freezeTree(createQualificationDefinition('frozen', 'Frozen', [pass]))
		qualifier.validate(frozen)
		qualifier.validate(frozen)
		expect(counting.validations.count).toBe(1)

		const subclassed = Object.freeze({
			id: 'sub',
			name: 'Sub',
			passes: Object.freeze(createSubclassArray([pass])),
		})
		qualifier.validate(subclassed)
		qualifier.validate(subclassed)
		expect(counting.validations.count).toBe(3)
		qualifier.destroy()

		const cap = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('limit', 'sum', [createStaticFactor('base', 500)]),
		])
		const gates = createLogicalDefinition('gates', 'Gates', [
			createRule('r1', [createAtom('x', 'above', 0)], createAtom('ok', 'equals', true)),
		])
		const rulings = [createRuling('r', 'gates', 'r1', 'referral', { message: 'Before' })]
		const mutable = {
			id: 'mut',
			name: 'Mutable',
			passes: [cap, gates],
			rulings,
		}
		const planChecker = createQualifier({ validate: false })
		expect(planChecker.qualify({ x: 1 }, mutable).findings[0]?.message).toEqual(['Before'])
		rulings.splice(
			0,
			1,
			createRuling('r', 'gates', 'r1', 'referral', { message: 'After {{qualification.cap}}' }),
		)
		expect(planChecker.qualify({ x: 1 }, mutable).findings[0]?.message).toEqual([
			'After ',
			{ field: ['qualification', 'cap'], actual: 500 },
		])
		planChecker.destroy()
	})

	it('preserves empty qualification root, symbolic __proto__, unbound symbolic root reads, mutable rule mutations, and non-enumerable subject parity', () => {
		const engine = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				createSymbolicReasoner(),
				createDeductiveReasoner(),
			],
			bail: false,
		})
		const owned = createQualifier()
		const injected = createQualifier({ engine })

		const faultPass = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('g', 'sum', [createFieldFactor('m', 'missing')]),
		])
		const rootGate = createLogicalDefinition('root', 'Root', [
			createRule(
				'r1',
				[createAtom(['qualification'], 'not', null)],
				createAtom('ok', 'equals', true),
			),
		])
		const rootDef = createQualificationDefinition('root-def', 'RootDef', [faultPass, rootGate], {
			rulings: [createRuling('r', 'root', 'r1', 'condition', { message: 'Ctx={{qualification}}' })],
		})
		expect(owned.qualify({}, rootDef)).toEqual(injected.qualify({}, rootDef))

		const protoDef = freezeTree(
			createQualificationDefinition(
				'proto',
				'Proto',
				[
					createSymbolicDefinition('sym', 'Sym', [
						createEquation('e1', createVariable('__proto__'), createConstant(42), '__proto__'),
					]),
					createLogicalDefinition('g', 'G', [
						createRule(
							'r1',
							[createAtom(['qualification', 'sym', '__proto__'], 'equals', 42)],
							createAtom('hit', 'equals', true),
						),
					]),
				],
				{ rulings: [createRuling('r', 'g', 'r1', 'restriction')] },
			),
		)
		const protoOwned = owned.qualify({ x: 1 }, protoDef)
		expect(protoOwned).toEqual(injected.qualify({ x: 1 }, protoDef))
		// @orkestrel/reason@0.0.29 stores symbolic state null-prototype, so `__proto__` is a plain
		// own key: the pass solves, the rule reads 42 from it, and the restriction fires.
		expect(protoOwned.success).toBe(true)
		expect(protoOwned.refusals).toEqual([])
		expect(protoOwned.faults).toEqual([])
		expect(protoOwned.eligibility).toBe('ineligible')
		expect(protoOwned.findings.map((finding) => finding.rule)).toEqual(['r1'])
		// The `__proto__` key must stay an own data key, never reach the prototype chain.
		expect(Object.getPrototypeOf({})).toBe(Object.prototype)
		expect(Object.getOwnPropertyNames(Object.prototype)).not.toContain('sym')
		expect(Reflect.get(Object.prototype, 'hit')).toBeUndefined()
		expect(Reflect.get(Object.prototype, '42')).toBeUndefined()

		const symQualDef = createQualificationDefinition('sym-root', 'SymRoot', [
			createQuantitativeDefinition('cap', 'Cap', [
				createFactorGroup('g', 'sum', [createStaticFactor('flat', 100)]),
			]),
			createSymbolicDefinition('sym', 'Sym', [
				createEquation('e1', createVariable('y'), createVariable('qualification'), 'y'),
			]),
		])
		expect(owned.qualify({}, symQualDef)).toEqual(injected.qualify({}, symQualDef))

		const ruleA = createRule('dup', [createAtom('x', 'above', 0)], createAtom('ok', 'equals', true))
		const mutRules = [ruleA]
		const mutDef = createQualificationDefinition(
			'mut-dup',
			'MutDup',
			[createLogicalDefinition('gates', 'Gates', mutRules)],
			{ rulings: [createRuling('r', 'gates', 'dup', 'restriction')] },
		)
		expect(owned.qualify({ x: 1 }, mutDef).eligibility).toBe('ineligible')
		expect(injected.qualify({ x: 1 }, mutDef).eligibility).toBe('ineligible')
		mutRules.push(ruleA)
		expect(captureError(() => owned.qualify({ x: 1 }, mutDef))).toMatchObject({
			code: 'DEFINITION',
		})
		expect(captureError(() => injected.qualify({ x: 1 }, mutDef))).toMatchObject({
			code: 'DEFINITION',
		})
		const noValEngine = createReason({
			reasoners: [createLogicalReasoner()],
			bail: false,
			validate: false,
		})
		const dupInjectedNoVal = createQualifier({ engine: noValEngine, validate: false })
		const injectedDup = dupInjectedNoVal.qualify({ x: 1 }, mutDef)
		expect(injectedDup.eligibility).toBe('referral')
		expect(injectedDup.refusals).toEqual([{ cause: 'malformed', path: ['gates'], rule: 'dup' }])
		dupInjectedNoVal.destroy()
		noValEngine.destroy()

		const nonEnum = Object.defineProperty({ id: 's1' }, 'age', { value: 30, enumerable: false })
		const ageDef = createQualificationDefinition(
			'age-check',
			'Age',
			[
				createLogicalDefinition('gates', 'Gates', [
					createRule('r1', [createAtom('age', 'above', 18)], createAtom('adult', 'equals', true)),
				]),
			],
			{ rulings: [createRuling('r', 'gates', 'r1', 'restriction')] },
		)
		expect(owned.qualify(nonEnum, ageDef)).toEqual(injected.qualify(nonEnum, ageDef))
		expect(owned.qualify(nonEnum, ageDef).eligibility).toBe('referral')

		const badOpt = captureError(() =>
			invokeUnchecked<unknown>(undefined, createQualifier, [{ trace: 'no' }]),
		)
		expect(isContractError(badOpt) && badOpt.message.startsWith('Qualifier:')).toBe(true)

		// Root Date term preserved identically on default #owned vs !#owned (deductive -> logical)
		const dt = new Date('2026-01-01T00:00:00.000Z')
		const seenFact = invokeUnchecked<ReturnType<typeof createFact>>(undefined, createFact, [
			'f-seen',
			'seen',
			[dt],
		])
		const dtDef = freezeTree(
			createQualificationDefinition(
				'dt-def',
				'DateDef',
				[
					createDeductiveDefinition(
						'ded',
						'Ded',
						[seenFact],
						[
							createDeduction(
								'd1',
								[createFact('p1', 'seen', ['?t'])],
								createFact('c1', 'noted', ['?t']),
							),
						],
					),
					createLogicalDefinition('gate', 'Gate', [
						createRule(
							'r1',
							[createAtom(['qualification', 'ded', 'derived', '0', 'terms', '0'], 'not', null)],
							createAtom('ok', 'equals', true),
						),
					]),
				],
				{
					rulings: [
						createRuling('r', 'gate', 'r1', 'condition', {
							message: 'at={{qualification.ded.derived.0.terms.0}}',
						}),
					],
				},
			),
		)
		const ownedDt = owned.qualify({}, dtDef)
		const injectedDt = injected.qualify({}, dtDef)
		expect(ownedDt).toEqual(injectedDt)
		expect(ownedDt.findings[0]?.checks[0]?.actual instanceof Date).toBe(true)
		expect(injectedDt.findings[0]?.checks[0]?.actual instanceof Date).toBe(true)

		// Logical conclusion targeting 'qualification' or ['qualification', 'cap'] supplied parity
		const cap500 = createQuantitativeDefinition('cap', 'Cap', [
			createFactorGroup('g', 'sum', [createStaticFactor('flat', 500)]),
		])
		for (const targetField of ['qualification', ['qualification', 'cap']] as const) {
			const suppliedDef = freezeTree(
				createQualificationDefinition(
					'supplied-root',
					'Supplied',
					[
						cap500,
						createLogicalDefinition('gates', 'Gates', [
							createRule(
								'r1',
								[createAtom('x', 'equals', 1)],
								createAtom(targetField, 'equals', true),
							),
						]),
					],
					{ rulings: [createRuling('r', 'gates', 'r1', 'restriction')] },
				),
			)
			expect(owned.qualify({ x: 1 }, suppliedDef)).toEqual(injected.qualify({ x: 1 }, suppliedDef))
			expect(owned.qualify({ x: 1 }, suppliedDef).success).toBe(false)
		}

		// Per-pass shape under validate: false keeps qualification root live for SubjectDoor parity
		const ownedNoVal = createQualifier({ validate: false })
		const injectedNoVal = createQualifier({ engine, validate: false })
		const passShaped = freezeTree(
			createQualificationDefinition('pass-shaped', 'PassShaped', [
				cap500,
				createLogicalDefinition(
					'p1',
					'P1',
					[createRule('r1', [createAtom('age', 'above', 18)], createAtom('ok', 'equals', true))],
					{
						shape: objectShape({
							age: numberShape(),
							qualification: objectShape({ cap: numberShape() }),
						}),
					},
				),
			]),
		)
		expect(ownedNoVal.qualify({ age: 30 }, passShaped)).toEqual(
			injectedNoVal.qualify({ age: 30 }, passShaped),
		)
		expect(ownedNoVal.qualify({ age: 30 }, passShaped).success).toBe(true)
		ownedNoVal.destroy()
		injectedNoVal.destroy()

		owned.destroy()
		injected.destroy()
		engine.destroy()
	})
})

describe('Qualifier — mutable definition #valid and #shaped cache guards', () => {
	it('re-validates and re-checks shape when a non-frozen definition is mutated between calls', () => {
		const pass = createLogicalDefinition('gates', 'Gates', [
			createRule('r', [createAtom('age', 'from', 18)], createAtom('ok', 'equals', true)),
		])
		const counting = createCountingReason({ reasoners: [createLogicalReasoner()], bail: false })
		const validated = createQualifier({ engine: counting })
		const mutableValid = createQualificationDefinition('d', 'd', [pass])
		const mutablePasses = [...mutableValid.passes]
		const mutableDef = { id: 'd', name: 'd', passes: mutablePasses }
		expect(validated.qualify({ age: 30 }, mutableDef).success).toBe(true)
		expect(validated.qualify({ age: 30 }, mutableDef).success).toBe(true)
		expect(counting.validations.count).toBe(2)
		mutablePasses.pop()
		expect(captureError(() => validated.qualify({ age: 30 }, mutableDef))).toMatchObject({
			code: 'DEFINITION',
		})
		validated.destroy()

		const unchecked = createQualifier({ validate: false })
		const mutableShaped = { id: 'd', name: 'd', passes: [pass] }
		expect(unchecked.qualify({ age: 30 }, mutableShaped).success).toBe(true)
		mutableShaped.id = ''
		expect(captureError(() => unchecked.qualify({ age: 30 }, mutableShaped))).toMatchObject({
			code: 'DEFINITION',
		})
		unchecked.destroy()
		counting.destroy()
	})
})
