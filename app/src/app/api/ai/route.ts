import { AI_TASKS, type AiTask } from '@/ai/prompt';
import { parseFacts } from '@/ai/facts';
import { callModel, aiConfig } from '@/ai/server';

/**
 * The AI proxy. The API key stays on the server (ANTHROPIC_API_KEY). It accepts only structured
 * diff facts and builds the prompt itself, so it cannot be used as a general-purpose chat proxy.
 */
export const dynamic = 'force-dynamic';

/** Biggest request body accepted, in bytes. */
const BODY_LIMIT = 24_000;

/** Whether AI is set up, so the app knows to offer it. */
export function GET(): Response {
  return Response.json({ available: aiConfig() !== null });
}

export async function POST(request: Request): Promise<Response> {
  const config = aiConfig();
  if (!config) return Response.json({ error: 'AI is not set up on this server.' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > BODY_LIMIT)
    return Response.json({ error: 'The request is too large.' }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: 'The request is not valid JSON.' }, { status: 400 });
  }
  const task = (body as { task?: unknown })?.task;
  const facts = parseFacts((body as { facts?: unknown })?.facts);
  if (!AI_TASKS.includes(task as AiTask) || !facts)
    return Response.json({ error: 'The request is not a diff to describe.' }, { status: 400 });
  const result = await callModel(config, task as AiTask, facts);
  return 'text' in result
    ? Response.json({ text: result.text, model: config.model })
    : Response.json({ error: result.error }, { status: 502 });
}
