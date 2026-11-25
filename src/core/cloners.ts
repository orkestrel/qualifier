import type { ReasonResult } from '@orkestrel/reason'
import { attempt, isArray, isObject, isRecord, isString, isSuccess } from '@orkestrel/contract'
import { isReasonResult } from '@orkestrel/reason'

/**
 * Copies a list, reading its length and each entry once.
 *
 * @param value - The value to copy
 * @param clone - Copies one entry. Default: carries it as it is
 * @returns A fresh list, or the value itself when it is no list
 *
 * @example
 * ```ts
 * import { cloneList } from '@orkestrel/qualifier'
 *
 * cloneList(['a', 'b']) // ['a', 'b']
 * cloneList('a')        // 'a'
 * ```
 */
export function cloneList(value: unknown, clone?: (entry: unknown) => unknown): unknown {
	if (!isArray<unknown>(value)) return value
	return Array.from({ length: value.length }, (_, index) => {
		const entry = value[index]
		return clone === undefined ? entry : clone(entry)
	})
}

/**
 * Copies the named members a value has into a plain record, reading each once.
 *
 * @remarks
 * An inherited member and an accessor count, so a class instance keeps what it gives. A member the
 * names leave out is dropped, and one the value lacks stays absent.
 *
 * @param value - The value to copy
 * @param names - The members to read
 * @param clones - Copies a member of that name; any other is carried as it is. Default: none
 * @returns A fresh record, or the value itself when it is a list or no object
 *
 * @example
 * ```ts
 * import { cloneMembers } from '@orkestrel/qualifier'
 *
 * cloneMembers({ a: 1, b: 2 }, ['a']) // { a: 1 }
 * ```
 */
export function cloneMembers(
	value: unknown,
	names: readonly PropertyKey[],
	clones: Readonly<Record<string, (member: unknown) => unknown>> = {},
): unknown {
	if (!isObject(value) || isArray(value)) return value
	return Object.fromEntries(
		names
			.filter((name) => Reflect.has(value, name))
			.map((name): readonly [PropertyKey, unknown] => {
				const member: unknown = Reflect.get(value, name)
				const clone = isString(name) && Object.hasOwn(clones, name) ? clones[name] : undefined
				return [name, clone === undefined ? member : clone(member)]
			}),
	)
}

/**
 * Copies an untrusted engine's answer, reading each member a verdict rests on once, and admits the
 * copy alone.
 *
 * @remarks
 * Reading the answer again could give another verdict, so everything is derived from the copy. A
 * check's and a refusal's `actual` and a check's expected value are carried by identity, and so are
 * the members that hold no verdict, such as a quantitative result's `groups`. A member its contract
 * does not name is dropped. It never throws.
 *
 * @param value - The answer
 * @returns The copy, or `undefined` when it is no reason result or throws on being read
 *
 * @example
 * ```ts
 * import { cloneReasonResult } from '@orkestrel/qualifier'
 * import { createLogicalDefinition, createLogicalReasoner } from '@orkestrel/reason'
 *
 * const result = createLogicalReasoner().reason({}, createLogicalDefinition('d', 'd', []))
 * cloneReasonResult(result)?.success          // true
 * cloneReasonResult({ success: true }) // undefined
 * ```
 */
export function cloneReasonResult(value: unknown): ReasonResult | undefined {
	const outcome = attempt(() =>
		cloneMembers(
			value,
			[
				'reasoning',
				'value',
				'groups',
				'conclusion',
				'rules',
				'count',
				'solutions',
				'bindings',
				'derived',
				'proof',
				'success',
				'trace',
				'refusals',
				'faults',
				'repairs',
				'defaulted',
			],
			{
				trace: (trace) => cloneList(trace),
				refusals: (refusals) =>
					cloneList(refusals, (refusal) =>
						cloneMembers(
							refusal,
							[
								'cause',
								'path',
								'rule',
								'group',
								'factor',
								'equation',
								'deduction',
								'index',
								'key',
								'operator',
								'field',
								'actual',
								'depth',
								'message',
							],
							{ path: (path) => cloneList(path), field: (field) => cloneList(field) },
						),
					),
				// A fault is a plain record of its declared members alone, so each one it has is copied.
				faults: (faults) =>
					cloneList(faults, (fault) =>
						isRecord(fault)
							? cloneMembers(fault, Reflect.ownKeys(fault), {
									path: (path) => cloneList(path),
									expected: (expected) => cloneList(expected),
								})
							: fault,
					),
				rules: (rules) =>
					cloneList(rules, (rule) =>
						cloneMembers(rule, ['id', 'state', 'premises', 'checks'], {
							premises: (premises) => cloneList(premises),
							checks: (checks) =>
								cloneList(checks, (read) =>
									cloneMembers(read, ['check', 'state', 'actual'], {
										check: (check) =>
											cloneMembers(check, ['field', 'operator', 'value'], {
												field: (field) => cloneList(field),
											}),
									}),
								),
						}),
					),
			},
		),
	)
	return isSuccess(outcome) && isReasonResult(outcome.value) ? outcome.value : undefined
}
