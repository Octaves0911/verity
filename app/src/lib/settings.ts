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
