import type { QualificationDefinition, QualificationResult } from './types.js'
import { parseJSONAs } from '@orkestrel/contract'
import { isQualificationDefinition, isQualificationResult } from './validators.js'

/**
 * Parses a JSON string into a {@link QualificationDefinition}, failing safe to `undefined`.
 *
 * @param json - The JSON text to parse
 * @returns A {@link QualificationDefinition}, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { createQualificationDefinition, parseQualificationDefinition } from '@orkestrel/qualifier'
 * import { createLogicalDefinition } from '@orkestrel/reason'
 *
 * const gates = createLogicalDefinition('gates', 'Gates', [])
 * const text = JSON.stringify(createQualificationDefinition('standard', 'Standard', [gates]))
 * parseQualificationDefinition(text) // the qualification definition, restored
 * parseQualificationDefinition('{}') // undefined
 * ```
 */
export function parseQualificationDefinition(json: string): QualificationDefinition | undefined {
	return parseJSONAs(json, isQualificationDefinition)
}

/**
 * Parses a JSON string into a {@link QualificationResult}, failing safe to `undefined`.
 *
 * @param json - The JSON text to parse
 * @returns A {@link QualificationResult}, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { createQualificationDefinition, createQualifier, parseQualificationResult } from '@orkestrel/qualifier'
 * import { createLogicalDefinition } from '@orkestrel/reason'
 *
 * const qualifier = createQualifier()
 * const gates = createLogicalDefinition('gates', 'Gates', [])
 * const def = createQualificationDefinition('standard', 'Standard', [gates])
 * const text = JSON.stringify(qualifier.qualify({ id: 's1' }, def))
 * parseQualificationResult(text) // the qualification result, restored
 * parseQualificationResult('{}') // undefined
 * qualifier.destroy()
 * ```
 */
export function parseQualificationResult(json: string): QualificationResult | undefined {
	return parseJSONAs(json, isQualificationResult)
}
