import type { DiffFacts } from './facts';
import { buildPrompt, type AiTask } from './prompt';

/** Server-only: talks to the Claude Messages API. Never import this from client components. */

export interface AiConfig {
  apiKey: string;
  model: string;
  endpoint: string;
}

/** A small, fast model is enough for messages and narration (PRD §9, cost control). */
export const DEFAULT_MODEL = 'claude-haiku-5-5';
const ENDPOINT = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
const TIMEOUT_MS = 20_000;
const MAX_TOKENS: Record<AiTask, number> = { narrate: 600, message: 300 };

export function aiConfig(env: Record<string, string | undefined> = process.env): AiConfig | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey || env.VERITY_AI_DISABLED === '1') return null;
  return {
    apiKey,
    model: env.VERITY_AI_MODEL?.trim() || DEFAULT_MODEL,
    endpoint: env.VERITY_AI_ENDPOINT?.trim() || ENDPOINT,
  };
}

interface MessagesResponse {
  content?: { type: string; text?: string }[];
}

export async function callModel(
  config: AiConfig,
  task: AiTask,
  facts: DiffFacts,
  fetcher: typeof fetch = fetch,
): Promise<{ text: string } | { error: string }> {
  const { system, user } = buildPrompt(task, facts);
  try {
    const response = await fetcher(config.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': API_VERSION,
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: MAX_TOKENS[task],
        system,
        messages: [{ role: 'user', content: user }],
        output_config: { effort: 'low' },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      // The status is enough; the body may echo request details.
      return { error: `The AI service answered with status ${response.status}.` };
    }
    const data = (await response.json()) as MessagesResponse;
    const text = (data.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
      .trim();
    return text ? { text } : { error: 'The AI service returned no text.' };
  } catch (e) {
    const name = (e as Error).name;
    return {
      error:
        name === 'TimeoutError'
          ? 'The AI service took too long.'
          : 'Could not reach the AI service.',
    };
  }
}
