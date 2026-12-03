import type { CompareView } from '@/engine/api';
import {
  factStrings,
  factsFromCompare,
  PLACEHOLDER,
  redactFacts,
  restorePlaceholders,
  type DiffFacts,
} from './facts';
import { allowedNumbers, groundText, REMOVED } from './ground';
import type { AiTask } from './prompt';
import { templateMessage, templateNarration } from './template';

/** A summary or message draft, and where it came from. AI text is always labelled as such. */
export interface Explanation {
  source: 'ai' | 'template';
  text: string;
  /** Numbers the AI wrote that the diff does not contain; they were taken out. */
  removed: string[];
  /** Why the automatic text is shown instead of AI, when that is the case. */
  note?: string;
  model?: string;
}

export interface ExplainOptions {
  enabled: boolean;
  redact: boolean;
  /** For tests; defaults to the browser's fetch. */
  fetcher?: typeof fetch;
  /** Where the AI proxy lives. */
  endpoint?: string;
}

const ENDPOINT = '/api/ai';
const CACHE_LIMIT = 50;
const cache = new Map<string, Explanation>();
let availability: Promise<boolean> | null = null;

/** Forget cached answers and the server's AI status (tests, and after settings change). */
export function resetExplainCache(): void {
  cache.clear();
  availability = null;
}

/** Whether the server has AI set up. Asked once per page. */
export function aiAvailable(fetcher: typeof fetch = fetch, endpoint = ENDPOINT): Promise<boolean> {
  availability ??= fetcher(endpoint)
    .then((r) => (r.ok ? (r.json() as Promise<{ available?: boolean }>) : { available: false }))
    .then((v) => v.available === true)
    .catch(() => false);
  return availability;
}

function template(task: AiTask, facts: DiffFacts, note?: string): Explanation {
  const text = task === 'narrate' ? templateNarration(facts) : templateMessage(facts);
  return { source: 'template', text, removed: [], ...(note ? { note } : {}) };
}

/**
 * Turns AI text back into something safe to show: real values in place of placeholders, and any
 * number the diff does not contain removed (P15).
 */
export function checkAiText(
  text: string,
  facts: DiffFacts,
  values: Map<string, string>,
): { text: string; removed: string[] } {
  const removed: string[] = [];
  const restored = restorePlaceholders(text, values).replace(PLACEHOLDER, (whole) => {
    removed.push(whole);
    return REMOVED;
  });
  const grounded = groundText(restored, allowedNumbers(factStrings(facts)));
  return { text: grounded.text, removed: [...removed, ...grounded.removed] };
}

/** A summary of a comparison (task "narrate") or a draft version message (task "message"). */
export async function explain(
  view: CompareView,
  task: AiTask,
  options: ExplainOptions,
): Promise<Explanation> {
  const facts = factsFromCompare(view);
  if (facts.counts.edited === 0 && facts.counts.sheetsChanged === 0) return template(task, facts);
  if (!options.enabled) return template(task, facts, 'AI is switched off in Settings.');
  const fetcher = options.fetcher ?? fetch;
  const endpoint = options.endpoint ?? ENDPOINT;
  if (!(await aiAvailable(fetcher, endpoint)))
    return template(task, facts, 'AI is not set up on this server.');

  const sent = options.redact ? redactFacts(facts) : { facts, values: new Map<string, string>() };
  // The facts are built in a fixed order, so their JSON identifies the diff. (No hashing here:
  // importing @verity/core into the page would pull the whole engine onto the main thread.)
  const key = JSON.stringify({ task, facts: sent.facts });
  const hit = cache.get(key);
  if (hit) return hit;

  let reply: { text?: string; error?: string; model?: string };
  try {
    const response = await fetcher(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ task, facts: sent.facts }),
    });
    reply = (await response.json()) as typeof reply;
    if (!response.ok || typeof reply.text !== 'string')
      return template(task, facts, `AI is unavailable (${reply.error ?? response.status}).`);
  } catch {
    return template(task, facts, 'AI is unavailable (no connection).');
  }

  const checked = checkAiText(reply.text!, facts, sent.values);
  const result: Explanation = {
    source: 'ai',
    text: checked.text,
    removed: checked.removed,
    ...(reply.model ? { model: reply.model } : {}),
  };
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
