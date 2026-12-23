import { defaultFilter } from "cmdk";

/**
 * How the command palette matches what is typed (issue #167). cmdk's fuzzy
 * score alone let a few scattered letters find a command ("ChatGPT" found
 * Settings › Chat), so a match is strong only when every word typed starts a
 * word of the entry's name or keywords ("acc" → Accounts, "new m" → New
 * mail). Weak (fuzzy-only) matches are shown after the search fallbacks.
 */

/** Lower case without accents, so "mote" finds "möte" and "e-post" finds "E-post". */
function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The words of a text: runs of letters and digits ("Settings › Accounts" → settings, accounts). */
export function paletteWords(s: string): string[] {
  return fold(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Whether every word of `query` starts a word of the label or the keywords. */
export function isStrongMatch(query: string, label: string, keywords: readonly string[]): boolean {
  const typed = paletteWords(query);
  if (typed.length === 0) return false;
  const words = [label, ...keywords].flatMap(paletteWords);
  return typed.every((t) => words.some((w) => w.startsWith(t)));
}

export interface Matchable {
  label: string;
  keywords: string[];
}

/**
 * The entries that match `query`, best first (cmdk's score, then the order
 * given): the strong matches, and the fuzzy-only ones apart.
 */
export function rankPalette<T extends Matchable>(query: string, entries: readonly T[]): { strong: T[]; weak: T[] } {
  const q = query.trim();
  const scored = entries.map((entry, i) => ({
    entry,
    i,
    score: defaultFilter(entry.label, q, entry.keywords),
    strong: isStrongMatch(q, entry.label, entry.keywords),
  }));
  const byScore = (a: (typeof scored)[number], b: (typeof scored)[number]) => b.score - a.score || a.i - b.i;
  return {
    strong: scored.filter((s) => s.strong).sort(byScore).map((s) => s.entry),
    weak: scored.filter((s) => !s.strong && s.score > 0).sort(byScore).map((s) => s.entry),
  };
}
