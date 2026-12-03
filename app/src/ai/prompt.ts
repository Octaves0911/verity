import type { DiffFacts } from './facts';

/** What the AI is asked to write. */
export type AiTask = 'narrate' | 'message';

export const AI_TASKS: readonly AiTask[] = ['narrate', 'message'];

const RULES = `You describe changes to a spreadsheet for the person who made or is reviewing them.
Use only the facts in the JSON you are given. Never calculate, estimate or invent a number:
every number you write must appear in the facts exactly as given. Placeholders such as [v1]
stand for hidden values; copy them exactly and never guess what they hide. Refer to cells by
their label, with the reference in brackets the first time, for example "Runway (months)
(Plan!F16)". Plain English, no Markdown, no preamble.`;

const TASKS: Record<AiTask, string> = {
  narrate: `Write two to four short sentences, under 80 words in total: what was edited, which
results moved and by how much, and any warning worth checking. Lead with the result that matters
most.`,
  message: `Write a version message (like a commit message): one line under 72 characters that
says what changed and its main effect. Then, only if it adds something, a blank line and one
sentence of detail.`,
};

/** The system prompt and the single user message for a task. Built on the server only. */
export function buildPrompt(task: AiTask, facts: DiffFacts): { system: string; user: string } {
  return {
    system: `${RULES}\n\n${TASKS[task]}`,
    user: `Facts about the change (computed by the spreadsheet, not by you):\n${JSON.stringify(facts)}`,
  };
}
