import type { DiffFacts, FactCell } from './facts';

/**
 * Narration without AI: the same facts, put into fixed sentences. Used when AI is switched off,
 * not set up, or not answering. Every number in it comes straight from the facts.
 */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function name(c: FactCell): string {
  return c.label ? `${c.label} (${c.ref})` : c.ref;
}

function movement(c: FactCell): string {
  const from = c.before === '' ? 'blank' : c.before;
  const to = c.after === '' ? 'blank' : c.after;
  return `${name(c)} ${c.formula === 'removed' ? 'was typed over: ' : ''}went from ${from} to ${to}`;
}

const sentence = (parts: string[]) => {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join('; ')} and ${parts[parts.length - 1]}`;
};

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export function templateNarration(facts: DiffFacts): string {
  const { counts } = facts;
  if (counts.edited === 0 && counts.sheetsChanged === 0 && counts.namedRanges === 0)
    return 'Nothing changed.';
  const out: string[] = [];
  const edits = facts.edited.slice(0, 3).map(movement);
  if (edits.length) {
    const more = counts.edited - edits.length;
    out.push(
      `${capital(sentence(edits))}${more > 0 ? `, plus ${plural(more, 'more edit')}` : ''}.`,
    );
  }
  const results = facts.impacted.filter((c) => c.result).slice(0, 3);
  const moved = (results.length ? results : facts.impacted.slice(0, 2)).map((c) =>
    movement(c).replace(' went from ', ' moves from '),
  );
  if (moved.length) out.push(`As a result, ${sentence(moved)}.`);
  if (counts.impacted > 0)
    out.push(`In all, ${plural(counts.impacted, 'calculated cell')} changed value.`);
  if (facts.structure.length) out.push(`${facts.structure.join('. ')}.`);
  if (counts.namedRanges > 0) out.push(`${plural(counts.namedRanges, 'named range')} changed.`);
  const warnings = facts.risks.filter((r) => r.severity === 'warning');
  if (warnings.length)
    out.push(
      `${plural(warnings.length, 'warning')} to check, starting with ${warnings[0]!.ref}: ${warnings[0]!.message}`,
    );
  return out.join(' ');
}

/** A version message without AI: the main edit, and the main result it moved. */
export function templateMessage(facts: DiffFacts): string {
  const first = facts.edited[0];
  if (!first) return facts.structure[0] ?? 'Update the workbook';
  const what = first.label ?? first.ref;
  const head =
    facts.counts.edited === 1
      ? `Set ${what} to ${first.after === '' ? 'blank' : first.after}`
      : `Change ${what} and ${plural(facts.counts.edited - 1, 'other cell')}`;
  const result = facts.impacted.find((c) => c.result);
  return result
    ? `${head} (${result.label ?? result.ref}: ${result.before} → ${result.after})`
    : head;
}
