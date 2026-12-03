/** Small per-browser preferences, kept in localStorage. */

const AUTHOR_KEY = 'verity:author';

/** The name saved versions are signed with. */
export function authorName(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY)?.trim() || 'You';
  } catch {
    return 'You';
  }
}

export function setAuthorName(name: string): void {
  try {
    localStorage.setItem(AUTHOR_KEY, name.trim());
  } catch {
    // Without storage the name lasts for this page only.
  }
}

/** AI preferences. AI is on by default (it only runs when the server has it set up). */
export interface AiSettings {
  /** Use AI for summaries and message drafts. Off means templated text only. */
  enabled: boolean;
  /** Replace cell values with placeholders before anything is sent. */
  redact: boolean;
}

const AI_KEY = 'verity:ai';
const AI_EVENT = 'verity:ai-settings';
const AI_DEFAULTS: AiSettings = { enabled: true, redact: false };

export function aiSettings(): AiSettings {
  try {
    const raw = localStorage.getItem(AI_KEY);
    if (!raw) return { ...AI_DEFAULTS };
    const v = JSON.parse(raw) as Partial<AiSettings>;
    return { enabled: v.enabled !== false, redact: v.redact === true };
  } catch {
    return { ...AI_DEFAULTS };
  }
}

export function setAiSettings(next: AiSettings): void {
  try {
    localStorage.setItem(AI_KEY, JSON.stringify(next));
  } catch {
    // Without storage the choice lasts for this page only.
  }
  window.dispatchEvent(new CustomEvent(AI_EVENT));
}

/** Calls `listener` whenever the AI preferences change in this tab. */
export function onAiSettings(listener: () => void): () => void {
  window.addEventListener(AI_EVENT, listener);
  return () => window.removeEventListener(AI_EVENT, listener);
}
