import {
	appendMatrixConflict,
	buildMatrixSubjects,
	dropMatrixRow,
	executeScenarios,
	filterMatrixDistinct,
	filterMatrixRows,
	replaceMatrixOutcome,
	replaceMatrixRow,
	replaceMatrixWhy,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import { listMatrices, readMatrices, readMatrix } from '@orkestrel/test/server'
import { describe, expect, it } from 'vitest'
import {
	buildEligibilityMatrixCases,
	buildLifecycleMatrixCases,
	buildLifecycleScenarios,
	createLifecycleContext,
	ELIGIBILITY_DOOR_VALUES,
	ELIGIBILITY_PASS_STATUSES,
	ELIGIBILITY_RULE_STATES,
	ELIGIBILITY_RULING_EFFECTS,
	ELIGIBILITY_RULING_SCOPES,
	QUALIFIER_LIFECYCLE_EVENTS,
	QUALIFIER_LIFECYCLE_STATES,
} from './setup.js'
import { MATRICES_DIRECTORY } from './setupServer.js'

describe('decision and transition matrices', () => {
	const matrices = readMatrices(MATRICES_DIRECTORY)
	const eligibility = readMatrix(MATRICES_DIRECTORY, 'eligibility')
	const lifecycle = readMatrix(MATRICES_DIRECTORY, 'lifecycle')

	it('discovers exactly the declared eligibility and lifecycle scopes', () => {
		expect(listMatrices(MATRICES_DIRECTORY)).toEqual(['eligibility', 'lifecycle'])
		expect(matrices.map((matrix) => matrix.scope)).toEqual(['eligibility', 'lifecycle'])
	})

	it('keeps both matrices structurally sound and conflict-free', () => {
		expect(scanMatrix(eligibility)).toEqual([])
		expect(scanMatrix(lifecycle)).toEqual([])
	})

	it('verifies complete eligibility coverage across live Qualifier runs', () => {
		const cases = filterMatrixDistinct(buildEligibilityMatrixCases())
		const subjects = cases.map((entry) => entry.subject)

		expect(scanMatrixUnlisted(eligibility, 'door', ELIGIBILITY_DOOR_VALUES)).toEqual([])
		expect(scanMatrixUnlisted(eligibility, 'passStatus', ELIGIBILITY_PASS_STATUSES)).toEqual([])
		expect(scanMatrixUnlisted(eligibility, 'rulingScope', ELIGIBILITY_RULING_SCOPES)).toEqual([])
		expect(scanMatrixUnlisted(eligibility, 'ruleState', ELIGIBILITY_RULE_STATES)).toEqual([])
		expect(scanMatrixUnlisted(eligibility, 'rulingEffect', ELIGIBILITY_RULING_EFFECTS)).toEqual([])
		expect(scanMatrixCases(eligibility, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(eligibility, subjects, 'eligibility', 'today')).toEqual([])
		expect(scanMatrixSilent(eligibility, subjects, 'scoped', 'today')).toEqual([])
		expect(scanMatrixSilent(eligibility, subjects, 'continues', 'today')).toEqual([])
		expect(scanMatrixIdle(eligibility, subjects, 'today')).toEqual([])
		expect(
			scanMatrixSpoken(eligibility, [
				[/\bdoor\b/iu, ['door']],
				[/\bscoped?\b/iu, ['rulingScope']],
			]),
		).toEqual([])
	})

	it('verifies the Qualifier lifecycle transition model and drives every StateScenario', async () => {
		const cases = filterMatrixDistinct(buildLifecycleMatrixCases())
		const subjects = buildMatrixSubjects({
			from: QUALIFIER_LIFECYCLE_STATES,
			event: QUALIFIER_LIFECYCLE_EVENTS,
		})

		expect(
			scanMatrixTransitions(lifecycle, {
				states: QUALIFIER_LIFECYCLE_STATES,
				events: QUALIFIER_LIFECYCLE_EVENTS,
				initial: ['active'],
				terminal: ['destroyed'],
			}),
		).toEqual([])
		expect(scanMatrixUnlisted(lifecycle, 'from', QUALIFIER_LIFECYCLE_STATES)).toEqual([])
		expect(scanMatrixUnlisted(lifecycle, 'event', QUALIFIER_LIFECYCLE_EVENTS)).toEqual([])
		expect(scanMatrixCases(lifecycle, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(lifecycle, subjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(lifecycle, subjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixIdle(lifecycle, subjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(lifecycle, [[/\bdestroy(?:ed|ing)?\b/iu, ['from', 'event']]])).toEqual(
			[],
		)

		await executeScenarios(buildLifecycleScenarios(), createLifecycleContext)
	})

	it('catches planted matrix faults across structure, completeness, transitions, and cases', () => {
		const cases = filterMatrixDistinct(buildEligibilityMatrixCases())
		const lifecycleSubjects = buildMatrixSubjects({
			from: QUALIFIER_LIFECYCLE_STATES,
			event: QUALIFIER_LIFECYCLE_EVENTS,
		})

		// Dropping an eligibility row leaves matching subjects silent and uncovered.
		const droppedEligibility = dropMatrixRow(eligibility, 'eligibility-8')
		expect(scanMatrixCases(droppedEligibility, cases, 'today').length).toBeGreaterThan(0)

		// Appending a conflicting outcome triggers a static conflict finding.
		const conflicted = appendMatrixConflict(eligibility, 'eligibility-8', 'eligibility', 'eligible')
		expect(scanMatrix(conflicted).some((finding) => finding.rule === 'conflict')).toBe(true)

		// Flipping an outcome catches implementation parity mismatch.
		const flippedOutcome = replaceMatrixOutcome(eligibility, 'eligibility-15', 'continues', 'yes')
		expect(scanMatrixCases(flippedOutcome, cases, 'today').length).toBeGreaterThan(0)

		// Filtering to a subset leaves real subjects uncovered.
		const filtered = filterMatrixRows(lifecycle, (row) => row.id !== 'lifecycle-4')
		expect(
			scanMatrixTransitions(filtered, {
				states: QUALIFIER_LIFECYCLE_STATES,
				events: QUALIFIER_LIFECYCLE_EVENTS,
				initial: ['active'],
				terminal: ['destroyed'],
			}).length,
		).toBeGreaterThan(0)

		// Replacing a terminal transition's target violates terminal immutability.
		const reopenedTerminal = replaceMatrixOutcome(lifecycle, 'lifecycle-4', 'to', 'active')
		expect(
			scanMatrixTransitions(reopenedTerminal, {
				states: QUALIFIER_LIFECYCLE_STATES,
				events: QUALIFIER_LIFECYCLE_EVENTS,
				initial: ['active'],
				terminal: ['destroyed'],
			}).length,
		).toBeGreaterThan(0)

		// Removing a condition check triggers spoken prose ungroundedness and silent/conflict faults.
		const ungrounded = replaceMatrixWhy(
			replaceMatrixRow(lifecycle, 'lifecycle-3', (row) => ({
				...row,
				checks: row.checks.filter((check) => check.field !== 'event'),
			})),
			'lifecycle-3',
			'Destroys the entity.',
		)
		expect(scanMatrixSpoken(ungrounded, [[/\bdestroy/iu, ['event']]]).length).toBeGreaterThan(0)
		expect(
			scanMatrixSilent(
				droppedEligibility,
				cases.map((c) => c.subject),
				'eligibility',
				'today',
			).length,
		).toBeGreaterThan(0)
		expect(lifecycleSubjects).toHaveLength(6)
	})
})
