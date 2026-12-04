/** Checks bisect can run on a cell. Plain data, safe to import from UI code. */
export type CheckOp = '>=' | '>' | '<=' | '<' | '=' | '!=' | 'no-error';

export const CHECK_OPS: Record<CheckOp, string> = {
  '>=': 'is at least',
  '>': 'is more than',
  '<=': 'is at most',
  '<': 'is less than',
  '=': 'equals',
  '!=': 'does not equal',
  'no-error': 'is not an error',
};
