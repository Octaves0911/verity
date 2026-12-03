import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAiText, explain, resetExplainCache } from '../src/ai/explain';
import {
  factStrings,
  factsFromCompare,
  parseFacts,
  redactFacts,
  type DiffFacts,
} from '../src/ai/facts';
import { allowedNumbers, findNumbers, groundText, REMOVED } from '../src/ai/ground';
import { buildPrompt } from '../src/ai/prompt';
import { aiConfig, callModel } from '../src/ai/server';
import { templateMessage, templateNarration } from '../src/ai/template';
import type { CompareView } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));
beforeEach(() => resetExplainCache());

/** The sample model with Engineers raised from 4 to 7 on a scenario, compared with main. */
async function hiringView(): Promise<CompareView> {
  const t = openTab(freshDatabaseName());
  tabs.push(t);
  const bytes = new Uint8Array(
    readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
  );
  const { state } = await t.engine.createWorkbook({
    name: 'Runway',
    source: { fileName: 'startup-runway.xlsx', bytes },
  });
  const inputs = state.sheets.find((s) => s.name === 'Inputs')!.id;
  await t.engine.createBranch('More hiring');
  await t.engine.setCells(inputs, [{ row: 5, col: 1, input: '7' }]);
  await t.engine.commit({ message: 'Hire three more engineers' });
  return t.engine.compare(
    { kind: 'branch', name: 'main' },
    { kind: 'branch', name: 'More hiring' },
  );
}

/** Numbers that survive in a text, as magnitudes. */
const numbersIn = (text: string) => findNumbers(text).map((n) => n.value * n.scale);

describe('finding numbers', () => {
  it('reads currency, separators, decimals, scales and signs', () => {
    const found = findNumbers('Burn +$31k, cash -2,745.69, growth 6%, 1.2M users, 5-3');
    expect(found.map((n) => [n.value, n.scale, n.decimals])).toEqual([
      [31, 1e3, 0],
      [2745.69, 1, 2],
      [6, 1, 0],
      [1.2, 1e6, 1],
      [5, 1, 0],
      [3, 1, 0],
    ]);
  });

  it('leaves cell references and placeholders alone', () => {
    expect(findNumbers('Plan!F16, Inputs!$B$6, Q1, [v12], A1:B2')).toEqual([]);
  });

  it('does not take "months" for a million', () => {
    expect(findNumbers('14 months').map((n) => n.scale)).toEqual([1]);
  });
});

describe('grounding', () => {
  it('removes a number the diff does not contain and keeps the rest', () => {
    const allowed = allowedNumbers(['14', '10', '4', '7']);
    const out = groundText(
      'Runway falls from 14 to 11 months as hiring rises from 4 to 7.',
      allowed,
    );
    expect(out.text).toBe(`Runway falls from 14 to ${REMOVED} months as hiring rises from 4 to 7.`);
    expect(out.removed).toEqual(['11']);
  });

  it('accepts a rounded or scaled form of a diff number, and a change without its sign', () => {
    const allowed = allowedNumbers(['$30,800', '-4', '-28.57%', '$1,200,000']);
    const out = groundText('Burn up $31k, runway down 4, about 29% less, from $1.2M', allowed);
    expect(out.removed).toEqual([]);
  });

  // Shrunk counterexample: "1,000" was read and the "0" after it hidden, then exposed by removal.
  it('P15 regression: digits running on after a number are checked too', () => {
    for (const text of ['1,0000', '1.2.3', '12,345,6789'])
      expect(groundText(groundText(text, []).text, []).removed).toEqual([]);
    expect(groundText('1,0000', [1])).toEqual({ text: `1,${REMOVED}`, removed: ['0000'] });
  });

  // P15: whatever the text, nothing ungrounded is left, and grounded text is left untouched.
  const fragment = fc.oneof(
    fc.constantFrom(' ', 'runway ', 'falls to ', '$', '-', '%', 'k ', ', ', '. ', 'F16 ', '[v2] '),
    fc.integer({ min: -1_000_000, max: 1_000_000 }).map(String),
    fc
      .double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true })
      .map((d) => d.toFixed(2)),
    fc.integer({ min: 0, max: 1e7 }).map((n) => n.toLocaleString('en-US')),
  );
  const allowedArb = fc.array(fc.double({ min: -1e7, max: 1e7, noNaN: true }), { maxLength: 8 });

  it('P15: numbers in AI text that do not appear in the diff are always stripped', () => {
    fc.assert(
      fc.property(fc.array(fragment, { maxLength: 30 }), allowedArb, (parts, allowed) => {
        const text = parts.join('');
        const once = groundText(text, allowed);
        // Every number left over is supported by the diff: grounding again removes nothing.
        expect(groundText(once.text, allowed).removed).toEqual([]);
        expect(once.text.includes(REMOVED) || once.removed.length === 0).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it('P15: text made only of diff numbers is left as it is', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1e6, max: 1e6 }), { minLength: 1, maxLength: 6 }),
        (values) => {
          const facts = values.map((v) => v.toLocaleString('en-US'));
          const text = `Moved ${facts.join(', then ')}.`;
          const out = groundText(text, allowedNumbers(facts));
          expect(out).toEqual({ text, removed: [] });
        },
      ),
    );
  });
});

describe('facts from a comparison', () => {
  it('cite the edit, the results first, with labels, and the warnings', async () => {
    const facts = factsFromCompare(await hiringView());
    expect(facts.edited).toEqual([
      expect.objectContaining({ ref: 'Inputs!B6', label: 'Engineers', before: '4', after: '7' }),
    ]);
    expect(facts.impacted[0]).toMatchObject({
      ref: 'Plan!F16',
      label: 'Runway (months)',
      before: '14',
      after: '10',
      change: '-4',
      result: true,
    });
    expect(facts.risks.some((r) => r.severity === 'warning' && r.ref === 'Plan!F11')).toBe(true);
    expect(facts.counts.edited).toBe(1);
  });

  it('survive the server check unchanged, and junk is refused', async () => {
    const facts = factsFromCompare(await hiringView());
    expect(parseFacts(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
    expect(parseFacts('hello')).toBeNull();
    expect(parseFacts({ counts: {}, edited: [{ ref: 1 }], extra: 'x' })).toEqual({
      edited: [],
      impacted: [],
      risks: [],
      counts: { edited: 0, impacted: 0, sheetsChanged: 0, namedRanges: 0 },
      structure: [],
      redacted: false,
    });
  });

  it('when redacted, carry no cell values, and the reply gets them back', async () => {
    const facts = factsFromCompare(await hiringView());
    const { facts: sent, values } = redactFacts(facts);
    const cited = [...sent.edited, ...sent.impacted];
    for (const c of cited)
      for (const v of [c.before, c.after, c.change, c.percent])
        if (v !== undefined) expect(v).toMatch(/^\[v\d+\]$/);
    for (const r of sent.risks) expect(findNumbers(r.message)).toEqual([]);
    expect(sent.redacted).toBe(true);
    const runway = sent.impacted[0]!;
    const reply = `Runway falls from ${runway.before} to ${runway.after}, not [v999].`;
    expect(checkAiText(reply, facts, values)).toEqual({
      text: `Runway falls from 14 to 10, not ${REMOVED}.`,
      removed: ['[v999]'],
    });
  });
});

describe('templated text', () => {
  it('describes the change in plain words', async () => {
    const facts = factsFromCompare(await hiringView());
    const text = templateNarration(facts);
    expect(text).toContain('Engineers (Inputs!B6) went from 4 to 7');
    expect(text).toContain('Runway (months) (Plan!F16) moves from 14 to 10');
    expect(text).toMatch(/warnings? to check/);
    expect(templateMessage(facts)).toBe('Set Engineers to 7 (Runway (months): 14 → 10)');
  });

  it('only ever uses numbers from the diff', async () => {
    const facts = factsFromCompare(await hiringView());
    const allowed = allowedNumbers(factStrings(facts));
    for (const text of [templateNarration(facts), templateMessage(facts)])
      expect(groundText(text, allowed).removed).toEqual([]);
  });
});

/** A fake AI proxy: answers GET with availability and POST with a fixed reply. */
function fakeProxy(reply: { status?: number; body: unknown }, available = true) {
  const calls: { body: unknown }[] = [];
  const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (!init || init.method !== 'POST') return Response.json({ available });
    calls.push({ body: JSON.parse(String(init.body)) });
    return Response.json(reply.body, { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe('explain', () => {
  it('uses the template when AI is switched off, without contacting anything', async () => {
    const view = await hiringView();
    const { fetcher } = fakeProxy({ body: { text: 'x' } });
    const out = await explain(view, 'narrate', { enabled: false, redact: false, fetcher });
    expect(out).toMatchObject({ source: 'template', note: 'AI is switched off in Settings.' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses the template when the server has no AI', async () => {
    const view = await hiringView();
    const { fetcher, calls } = fakeProxy({ body: {} }, false);
    const out = await explain(view, 'narrate', { enabled: true, redact: false, fetcher });
    expect(out.source).toBe('template');
    expect(out.note).toBe('AI is not set up on this server.');
    expect(calls).toHaveLength(0);
  });

  it('labels AI text, strips invented numbers, and caches by diff', async () => {
    const view = await hiringView();
    const { fetcher, calls } = fakeProxy({
      body: { text: 'Hiring rises to 7; runway falls from 14 to 11 months.', model: 'm' },
    });
    const options = { enabled: true, redact: false, fetcher };
    const out = await explain(view, 'narrate', options);
    expect(out).toEqual({
      source: 'ai',
      text: `Hiring rises to 7; runway falls from 14 to ${REMOVED} months.`,
      removed: ['11'],
      model: 'm',
    });
    await explain(view, 'narrate', options);
    expect(calls).toHaveLength(1);
    const sent = calls[0]!.body as { task: string; facts: DiffFacts };
    expect(sent.task).toBe('narrate');
    expect(sent.facts.edited[0]!.after).toBe('7');
  });

  it('sends placeholders, not values, in redaction mode', async () => {
    const view = await hiringView();
    const { fetcher, calls } = fakeProxy({ body: { text: 'Runway goes from [v3] to [v4].' } });
    const out = await explain(view, 'narrate', { enabled: true, redact: true, fetcher });
    const body = JSON.stringify(calls[0]!.body);
    expect(body).not.toContain('"14"');
    expect(body).not.toContain('171,659');
    expect(out.source).toBe('ai');
    expect(numbersIn(out.text).length).toBeGreaterThan(0);
    expect(out.removed).toEqual([]);
  });

  it('falls back to the template when the AI fails', async () => {
    const view = await hiringView();
    const { fetcher } = fakeProxy({ status: 502, body: { error: 'down' } });
    const out = await explain(view, 'message', { enabled: true, redact: false, fetcher });
    expect(out).toMatchObject({ source: 'template', note: 'AI is unavailable (down).' });
    expect(out.text).toBe('Set Engineers to 7 (Runway (months): 14 → 10)');
  });
});

describe('the server side', () => {
  it('is only set up with a key', () => {
    expect(aiConfig({})).toBeNull();
    expect(aiConfig({ ANTHROPIC_API_KEY: 'k', VERITY_AI_DISABLED: '1' })).toBeNull();
    expect(aiConfig({ ANTHROPIC_API_KEY: ' k ' })).toMatchObject({
      apiKey: 'k',
      model: 'claude-haiku-5-5',
    });
  });

  it('builds the prompt from the facts alone and reads the text reply', async () => {
    const facts = factsFromCompare(await hiringView());
    let request: { url: string; init: RequestInit } | null = null;
    const fetcher = (async (url: string, init: RequestInit) => {
      request = { url, init };
      return Response.json({
        content: [
          { type: 'thinking', thinking: '…' },
          { type: 'text', text: ' Runway falls from 14 to 10. ' },
        ],
      });
    }) as unknown as typeof fetch;
    const config = aiConfig({ ANTHROPIC_API_KEY: 'secret' })!;
    expect(await callModel(config, 'narrate', facts, fetcher)).toEqual({
      text: 'Runway falls from 14 to 10.',
    });
    const sent = JSON.parse(String(request!.init.body)) as {
      system: string;
      messages: { content: string }[];
    };
    const prompt = buildPrompt('narrate', facts);
    expect(sent.system).toBe(prompt.system);
    expect(sent.messages[0]!.content).toBe(prompt.user);
    expect(sent.messages[0]!.content).toContain(JSON.stringify(facts));
    expect((request!.init.headers as Record<string, string>)['x-api-key']).toBe('secret');
  });

  it('reports failures without passing on the service body', async () => {
    const facts = factsFromCompare(await hiringView());
    const config = aiConfig({ ANTHROPIC_API_KEY: 'secret' })!;
    const failing = (async () =>
      new Response('{"echo":"secret"}', { status: 401 })) as unknown as typeof fetch;
    expect(await callModel(config, 'message', facts, failing)).toEqual({
      error: 'The AI service answered with status 401.',
    });
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await callModel(config, 'message', facts, offline)).toEqual({
      error: 'Could not reach the AI service.',
    });
  });

  it('the route refuses anything but diff facts', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'secret');
    try {
      const { GET, POST } = await import('../src/app/api/ai/route');
      expect(await GET().json()).toEqual({ available: true });
      const post = (body: string) => POST(new Request('http://x/api/ai', { method: 'POST', body }));
      expect((await post('not json')).status).toBe(400);
      expect((await post(JSON.stringify({ task: 'chat', facts: {} }))).status).toBe(400);
      expect((await post('x'.repeat(30_000))).status).toBe(413);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
