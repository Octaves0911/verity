import type { CompareView, DiffCellView } from '@/engine/api';

/**
 * The only thing an AI prompt is built from: the computed diff, cut down to the cells it cites.
 * Plain JSON, so the server can check its shape before using it.
 */
export interface FactCell {
  /** Sheet and address, for example "Plan!F16". */
  ref: string;
  label?: string;
  before: string;
  after: string;
  /** Change of the calculated value, formatted, for example "-4" or "+3". */
  change?: string;
  /** Change as a percentage of the old value, for example "-29%". */
  percent?: string;
  /** A final result: nothing else is calculated from it. */
  result?: boolean;
  /** What happened to a formula in an edited cell. */
  formula?: 'added' | 'removed' | 'edited';
}

export interface DiffFacts {
  edited: FactCell[];
  impacted: FactCell[];
  risks: { ref: string; severity: 'warning' | 'info'; message: string }[];
  counts: { edited: number; impacted: number; sheetsChanged: number; namedRanges: number };
  /** Sheet-level changes in words, for example "Plan: 2 rows inserted". */
  structure: string[];
  /** Values have been replaced by placeholders such as [v1]. */
  redacted: boolean;
}

/** How many cells of each kind a prompt cites. */
export const FACT_LIMITS = { edited: 12, impacted: 8, risks: 8, structure: 8 } as const;
/** Longest text passed on for any one value. */
const TEXT_LIMIT = 60;

const clip = (text: string) =>
  text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 1)}…` : text;

function signed(n: number): string {
  const rounded = Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 100) / 100;
  const text = Math.abs(rounded).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `${rounded < 0 ? '-' : '+'}${text}`;
}

function cellFacts(sheet: string, c: DiffCellView): FactCell {
  const fact: FactCell = {
    ref: `${sheet}!${c.address}`,
    before: clip(c.before),
    after: clip(c.after),
  };
  const label = c.label ?? c.header;
  if (label) fact.label = clip(label);
  if (c.delta !== null && c.delta !== 0) fact.change = signed(c.delta);
  if (c.percent !== null && Number.isFinite(c.percent) && c.delta !== 0)
    fact.percent = `${signed(c.percent * 100)}%`;
  if (c.isOutput) fact.result = true;
  if (c.formula && c.formula !== 'none') fact.formula = c.formula;
  return fact;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function structureOf(view: CompareView): string[] {
  const out: string[] = [];
  for (const s of view.sheets) {
    if (s.status === 'added') out.push(`Sheet ${s.name} added`);
    else if (s.status === 'removed') out.push(`Sheet ${s.name} removed`);
    else {
      if (s.renamedFrom) out.push(`Sheet ${s.renamedFrom} renamed to ${s.name}`);
      const parts = [
        s.rowsInserted && `${plural(s.rowsInserted, 'row')} inserted`,
        s.rowsDeleted && `${plural(s.rowsDeleted, 'row')} deleted`,
        s.rowsMoved && `${plural(s.rowsMoved, 'row')} moved`,
        s.colsInserted && `${plural(s.colsInserted, 'column')} inserted`,
        s.colsDeleted && `${plural(s.colsDeleted, 'column')} deleted`,
        s.colsMoved && `${plural(s.colsMoved, 'column')} moved`,
      ].filter(Boolean);
      if (parts.length) out.push(`${s.name}: ${parts.join(', ')}`);
    }
  }
  return out.slice(0, FACT_LIMITS.structure);
}

/** The facts of a comparison: every edit (up to a limit), the biggest moves (results first), the risks. */
export function factsFromCompare(view: CompareView): DiffFacts {
  const edited = view.sheets
    .flatMap((s) => s.edited.map((c) => cellFacts(s.name, c)))
    .slice(0, FACT_LIMITS.edited);
  const impacted = view.sheets
    .flatMap((s) => s.impacted.map((c) => ({ c, sheet: s.name })))
    // Results first; among them, ones on a labelled row (a headline figure such as the runway)
    // before the last cell of a column series; then by how much they moved.
    .sort(
      (a, b) =>
        Number(Boolean(b.c.isOutput)) - Number(Boolean(a.c.isOutput)) ||
        Number(Boolean(b.c.label)) - Number(Boolean(a.c.label)) ||
        Math.abs(b.c.percent ?? 0) - Math.abs(a.c.percent ?? 0),
    )
    .slice(0, FACT_LIMITS.impacted)
    .map(({ c, sheet }) => cellFacts(sheet, c));
  const risks = [...view.risks]
    .sort((a, b) => Number(b.severity === 'warning') - Number(a.severity === 'warning'))
    .slice(0, FACT_LIMITS.risks)
    .map((r) => ({
      ref: `${r.sheetName}!${r.address}`,
      severity: r.severity,
      message: clip(r.message),
    }));
  return {
    edited,
    impacted,
    risks,
    counts: { ...view.counts },
    structure: structureOf(view),
    redacted: false,
  };
}

/** A placeholder such as [v3]. */
export const PLACEHOLDER = /\[v(\d+)\]/g;

/** Number-like runs inside free text (risk messages), to mask under redaction. */
const NUMBER_RUN = /[-+−]?\$?\d[\d,]*(?:\.\d+)?%?/g;

/**
 * Masks every cell value (before, after, change, and numbers inside risk messages) with a
 * placeholder, so values never leave the device. Labels, sheet names and addresses stay so the
 * text still makes sense. `restore` puts the real values back into the AI's reply.
 */
export function redactFacts(facts: DiffFacts): {
  facts: DiffFacts;
  values: Map<string, string>;
} {
  const values = new Map<string, string>();
  const byValue = new Map<string, string>();
  const mask = (value: string): string => {
    if (value === '') return value;
    let key = byValue.get(value);
    if (!key) {
      key = `[v${values.size + 1}]`;
      values.set(key, value);
      byValue.set(value, key);
    }
    return key;
  };
  const cell = (c: FactCell): FactCell => {
    const out: FactCell = { ...c, before: mask(c.before), after: mask(c.after) };
    if (c.change !== undefined) out.change = mask(c.change);
    if (c.percent !== undefined) out.percent = mask(c.percent);
    return out;
  };
  return {
    facts: {
      ...facts,
      edited: facts.edited.map(cell),
      impacted: facts.impacted.map(cell),
      risks: facts.risks.map((r) => ({ ...r, message: r.message.replace(NUMBER_RUN, mask) })),
      redacted: true,
    },
    values,
  };
}

/** Puts real values back in place of placeholders. Unknown placeholders are left for grounding to flag. */
export function restorePlaceholders(text: string, values: Map<string, string>): string {
  return text.replace(PLACEHOLDER, (whole) => values.get(whole) ?? whole);
}

/** Every number the facts contain, as written: what AI text is allowed to mention. */
export function factStrings(facts: DiffFacts): string[] {
  const cells = [...facts.edited, ...facts.impacted];
  return [
    ...cells.flatMap((c) => [c.before, c.after, c.change ?? '', c.percent ?? '', c.label ?? '']),
    ...facts.risks.map((r) => r.message),
    ...facts.structure,
    String(facts.counts.edited),
    String(facts.counts.impacted),
    String(facts.counts.sheetsChanged),
    String(facts.counts.namedRanges),
    String(facts.risks.filter((r) => r.severity === 'warning').length),
    String(facts.risks.length),
  ];
}

// ---------------------------------------------------------------------------------------------
// Checking facts that arrive at the server.

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? clip(v) : null);
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : 0;

function parseCell(v: unknown): FactCell | null {
  if (!isRecord(v)) return null;
  const ref = str(v.ref);
  const before = str(v.before);
  const after = str(v.after);
  if (ref === null || before === null || after === null) return null;
  const cell: FactCell = { ref, before, after };
  const label = str(v.label);
  const change = str(v.change);
  const percent = str(v.percent);
  if (label) cell.label = label;
  if (change) cell.change = change;
  if (percent) cell.percent = percent;
  if (v.result === true) cell.result = true;
  if (v.formula === 'added' || v.formula === 'removed' || v.formula === 'edited')
    cell.formula = v.formula;
  return cell;
}

function list<T>(v: unknown, limit: number, parse: (item: unknown) => T | null): T[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, limit)
    .map(parse)
    .filter((x): x is T => x !== null);
}

/** Rebuilds facts from untrusted JSON, keeping only known fields within the limits. */
export function parseFacts(v: unknown): DiffFacts | null {
  if (!isRecord(v) || !isRecord(v.counts)) return null;
  return {
    edited: list(v.edited, FACT_LIMITS.edited, parseCell),
    impacted: list(v.impacted, FACT_LIMITS.impacted, parseCell),
    risks: list(v.risks, FACT_LIMITS.risks, (r) => {
      if (!isRecord(r)) return null;
      const ref = str(r.ref);
      const message = str(r.message);
      if (ref === null || message === null) return null;
      return { ref, message, severity: r.severity === 'warning' ? 'warning' : 'info' } as const;
    }),
    counts: {
      edited: count(v.counts.edited),
      impacted: count(v.counts.impacted),
      sheetsChanged: count(v.counts.sheetsChanged),
      namedRanges: count(v.counts.namedRanges),
    },
    structure: list(v.structure, FACT_LIMITS.structure, str),
    redacted: v.redacted === true,
  };
}
