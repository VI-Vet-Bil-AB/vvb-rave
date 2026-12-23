/**
 * The command palette's recently used entries (issue #167): with nothing
 * typed they come first, the last used on top. Kept in this browser only,
 * by entry id (a command, a folder, an account's inbox); an id the palette
 * no longer has (a folder deleted, another account signed in) is skipped.
 */

const STORAGE_KEY = "rav-palette-recent";
/** How many are kept and shown. */
export const MAX_RECENT = 5;

/** The ids, the last used first. */
export function loadRecent(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

/** Put an entry first, returning the new list. */
export function noteRecent(id: string): string[] {
  const next = [id, ...loadRecent().filter((v) => v !== id)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the list just is not kept.
  }
  return next;
}
