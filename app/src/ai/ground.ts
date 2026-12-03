/**
 * Grounding (property P15): numbers in AI text that do not appear in the diff are removed.
 *
 * A "number" is any run of digits that is not part of a cell reference or placeholder (digits
 * right after a letter, as in F16, Q1 or [v1]). It may carry a sign, a currency symbol, thousands
 * separators, decimals and a scale (k, m, bn, %). It is grounded when some number in the diff,
 * rounded to the precision the text uses, gives the same figure, ignoring sign (a drop "by 4" is
 * the delta -4).
 */

export const REMOVED = '[number removed]';

/** Sign, currency, digits, decimals, scale. Leading digits are checked separately (see `isPartOfWord`). */
const NUMBER =
  /([-+−]?)([$£€]?)((?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|\.\d+)(?:\s?(%|k|K|m|M|bn|million|thousand|billion)(?![\p{L}\p{N}]))?/gu;

const SCALES: Record<string, number> = {
  k: 1e3,
  K: 1e3,
  thousand: 1e3,
  m: 1e6,
  M: 1e6,
  million: 1e6,
  bn: 1e9,
  billion: 1e9,
};

interface NumberToken {
  start: number;
  end: number;
  value: number;
  decimals: number;
  scale: number;
}

/**
 * Digits right after a letter belong to a word or reference (F16, Q1, [v1]). Digits right after
 * other digits are not skipped: they follow a number that was just read, so they are a number.
 */
const WORD = /[\p{L}_]/u;

/** Every number in a text, in order. */
export function findNumbers(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const sign = m[1] ?? '';
    const digits = m[3]!;
    // Where the currency symbol or digits begin. What comes before decides whether this is
    // a number on its own or part of something like F16, Q1, [v1] or $B$6.
    const lead = m.index! + sign.length;
    const before = text[lead - 1];
    if (sign === '' && before !== undefined && WORD.test(before)) continue;
    const plain = digits.replace(/,/g, '');
    const dot = plain.indexOf('.');
    out.push({
      start: m.index!,
      end: m.index! + m[0].length,
      value: Number(plain),
      decimals: dot < 0 ? 0 : plain.length - dot - 1,
      scale: SCALES[m[4] ?? ''] ?? 1,
    });
  }
  return out;
}

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

function roundTo(x: number, decimals: number): number {
  const f = 10 ** Math.min(decimals, 12);
  return Math.round(x * f) / f;
}

/** The numbers found in some trusted texts (the facts), as plain magnitudes. */
export function allowedNumbers(texts: readonly string[]): number[] {
  const out = new Set<number>();
  for (const text of texts)
    for (const n of findNumbers(text)) {
      out.add(Math.abs(n.value));
      out.add(Math.abs(n.value * n.scale));
    }
  return [...out];
}

function grounded(n: NumberToken, allowed: readonly number[]): boolean {
  const scales = n.scale === 1 ? [1] : [n.scale, 1];
  return scales.some((scale) =>
    allowed.some((a) => close(roundTo(a / scale, n.decimals), n.value)),
  );
}

export interface GroundResult {
  text: string;
  /** The numbers taken out, as they were written. */
  removed: string[];
}

/** Removes every number from `text` that the allowed numbers do not support. */
export function groundText(text: string, allowed: readonly number[]): GroundResult {
  const removed: string[] = [];
  let out = '';
  let at = 0;
  for (const n of findNumbers(text)) {
    if (grounded(n, allowed)) continue;
    removed.push(text.slice(n.start, n.end));
    out += text.slice(at, n.start) + REMOVED;
    at = n.end;
  }
  return { text: out + text.slice(at), removed };
}
