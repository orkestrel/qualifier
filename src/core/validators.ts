import type { Guard, JSONValue } from '@orkestrel/contract'
import type {
	Derivation,
	Eligibility,
	Finding,
	MessageSlot,
	QualificationDefinition,
	QualificationEffect,
	QualificationResult,
	Ruling,
} from './types.js'
import {
	arrayOf,
	isAuditFault,
	isBoolean,
	isJSONValue,
	isNonEmptyArray,
	isNonEmptyString,
	isNumber,
	isRecord,
	isString,
	literalOf,
	objectOf,
	recordOf,
	unionOf,
	whereOf,
} from '@orkestrel/contract'
import { ELIGIBILITIES, QUALIFICATION_EFFECTS } from './constants.js'
import {
	isCheckResult,
	isCheckState,
	isContractShape,
	isDefinition,
	isFieldPath,
	isReasonRefusal,
} from '@orkestrel/reason'

/**
 * Determines whether a value is an {@link Eligibility} literal.
 *
 * @remarks
 * The guard is total and leaves nothing unchecked: a scalar union has no open or exact
 * axis.
 *
 * @param value - The value to test
 * @returns True if `value` is one of the eligibility literals; false otherwise
 */
export const isEligibility: Guard<Eligibility> = literalOf(...ELIGIBILITIES)

/**
 * Determines whether a value is a {@link QualificationEffect} literal.
 *
 * @remarks
 * The guard is total and leaves nothing unchecked: a scalar union has no open or exact
 * axis.
 *
 * @param value - The value to test
 * @returns True if `value` is one of the effect literals; false otherwise
 */
export const isQualificationEffect: Guard<QualificationEffect> = literalOf(...QUALIFICATION_EFFECTS)

/**
 * Determines whether a value is an open string-keyed record of {@link Eligibility} values.
 *
 * @remarks
 * Every own string-named value is checked through {@link isEligibility}, including
 * non-enumerable values. Inherited and symbol-named members are left unchecked because they
 * are outside the own string-keyed record this guard certifies.
 *
 * @param value - The value to test
 * @returns True if `value` is a non-array object whose own string-named values are
 * eligibilities; false otherwise
 */
export const isEligibilityRecord: Guard<Readonly<Record<string, Eligibility>>> = whereOf(
	objectOf({}),
	(record): record is Readonly<Record<string, Eligibility>> =>
		Object.getOwnPropertyNames(record).every((key) => isEligibility(Reflect.get(record, key))),
)

/**
 * Determines whether a value is an open result-side {@link MessageSlot}.
 *
 * @remarks
 * `field` is checked. `actual` must be present and may hold anything, and is never read, because
 * its published type is `unknown`. Unknown members are admitted, because an open result admits
 * what the published contract does not name.
 *
 * @param value - The value to test
 * @returns True if the slot names a field and carries a value; false otherwise
 *
 * @example
 * ```ts
 * import { isMessageSlot } from '@orkestrel/qualifier'
 *
 * isMessageSlot({ field: ['age'], actual: undefined }) // true
 * isMessageSlot({ field: ['age'] })                    // false
 * ```
 */
export const isMessageSlot: Guard<MessageSlot> = whereOf(
	objectOf({ field: isFieldPath }),
	(slot): slot is MessageSlot => Reflect.has(slot, 'actual'),
)

/**
 * Determines whether a value is an open result-side {@link Finding}.
 *
 * @remarks
 * Every published member is checked, including each nested {@link MessageSlot} and check result.
 * Optional `scope` and `message` members may be absent or `undefined`; a present defined value is
 * checked in full. Unknown members are admitted, because a foreign result implementation may add
 * them without changing the published contract.
 *
 * @param value - The value to test
 * @returns True if every published finding member is valid; false otherwise
 */
export const isFinding: Guard<Finding> = objectOf(
	{
		id: isString,
		pass: isString,
		rule: isString,
		effect: isQualificationEffect,
		scope: isString,
		state: isCheckState,
		message: arrayOf(unionOf(isString, isMessageSlot)),
		checks: arrayOf(isCheckResult),
	},
	['scope', 'message'],
)

/**
 * Determines whether a value is an open result-side {@link Derivation}.
 *
 * @remarks
 * Every published member is checked: `value` follows the published `number` type, including
 * `NaN` and the infinities. Unknown members are admitted, because a foreign result
 * implementation may add them without changing the published contract.
 *
 * @param value - The value to test
 * @returns True if every published derivation member is valid; false otherwise
 */
export const isDerivation: Guard<Derivation> = objectOf({
	id: isString,
	value: isNumber,
	success: isBoolean,
	trace: arrayOf(isString),
	refusals: arrayOf(isReasonRefusal),
	faults: arrayOf(isAuditFault),
})

/**
 * Determines whether a value is an open {@link QualificationResult} returned by a qualifier.
 *
 * @remarks
 * This guard is result-postured for values returned through a borrowed qualifier interface. It
 * checks the complete published result closure — eligibility, scope values, findings,
 * derivations, success, and the audit trail — and admits unknown members and class instances,
 * because a borrowed `QualifierInterface` implementation may add them beyond the
 * published contract.
 *
 * @param value - The value to test
 * @returns True if every published qualification-result member is valid; false otherwise
 */
export const isQualificationResult: Guard<QualificationResult> = objectOf({
	id: isString,
	name: isString,
	eligibility: isEligibility,
	scopes: isEligibilityRecord,
	findings: arrayOf(isFinding),
	derivations: arrayOf(isDerivation),
	success: isBoolean,
	trace: arrayOf(isString),
	refusals: arrayOf(isReasonRefusal),
	faults: arrayOf(isAuditFault),
	repairs: arrayOf(isAuditFault),
	defaulted: arrayOf(isFieldPath),
})

/**
 * Determines whether a value is an exact {@link Ruling} record.
 *
 * @remarks
 * Every authored ruling member and the complete key set are checked. Nothing is left
 * unchecked, because this package owns the authored input record.
 *
 * @param value - The value to test
 * @returns True if `value` carries every ruling member and no unknown key; false otherwise
 */
export const isRuling: Guard<Ruling> = recordOf(
	{
		id: isString,
		pass: isString,
		rule: isString,
		effect: isQualificationEffect,
		scope: isString,
		message: isString,
	},
	['scope', 'message'],
)

/**
 * Determines whether a value is a definition's `metadata`: a record of JSON values.
 *
 * @param value - The value to test
 * @returns True for a record whose every value is JSON; false otherwise
 *
 * @example
 * ```ts
 * import { isDefinitionMetadata } from '@orkestrel/qualifier'
 *
 * isDefinitionMetadata({ a: 1 })          // true
 * isDefinitionMetadata({ a: Number.NaN }) // false
 * ```
 */
export const isDefinitionMetadata: Guard<Readonly<Record<string, JSONValue>>> = whereOf(
	isRecord,
	(record): record is Readonly<Record<string, JSONValue>> => isJSONValue(record),
)

/**
 * Determines whether a value is an exact {@link QualificationDefinition} record.
 *
 * @remarks
 * Every authored definition member, the nested pass and ruling shapes, and the complete key
 * set are checked. `id` and `name` must be non-empty strings, and `passes` must hold at
 * least one pass. Nothing is left unchecked, because this package owns the authored input
 * record.
 *
 * @param value - The value to test
 * @returns True if `value` carries every definition member and no unknown key; false otherwise
 */
export const isQualificationDefinition: Guard<QualificationDefinition> = recordOf(
	{
		id: isNonEmptyString,
		name: isNonEmptyString,
		description: isString,
		passes: whereOf(arrayOf(isDefinition), isNonEmptyArray),
		rulings: arrayOf(isRuling),
		metadata: isDefinitionMetadata,
		shape: isContractShape,
	},
	['description', 'rulings', 'metadata', 'shape'],
)
