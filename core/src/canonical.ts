/**
 * Canonical serialization.
 *
 * The same logical value must always serialize to the same string, so it always hashes
 * identically. Rules:
 *  - object keys are sorted (UTF-16 code unit order)
 *  - properties whose value is `undefined` are omitted
 *  - `-0` is written as `0`
 *  - `NaN` and `Infinity` are rejected (they are not valid JSON and not valid cell values)
 *  - no insignificant whitespace
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) {
        throw new Error(`Cannot canonicalize non-finite number: ${value}`);
      }
      return Object.is(value, -0) ? '0' : String(value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) {
        return '[' + value.map((item) => canonicalize(item)).join(',') + ']';
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record)
        .filter((k) => record[k] !== undefined)
        .sort();
      return (
        '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(record[k])).join(',') + '}'
      );
    }
    default:
      throw new Error(`Cannot canonicalize value of type ${typeof value}`);
  }
}
