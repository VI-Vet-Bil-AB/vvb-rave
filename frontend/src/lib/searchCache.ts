import type { InfiniteData, Query, QueryClient } from "@tanstack/react-query";
import type { SearchResponse } from "@/types/message";

/**
 * Reload the search results (Rav's own and the IMAP server's hits) after
 * messages were moved, deleted, flagged, tagged or snoozed, so a hit that left
 * its folder disappears and the rest show their new state. Only the results
 * on screen are fetched again; the rest are marked stale.
 */
export function refreshSearchResults(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["search"] });
  void queryClient.invalidateQueries({ queryKey: ["search-server"] });
}

/** The words of `is:` that a flag decides (Gmail's and IMAP's names). */
const FLAG_WORDS: Record<string, readonly string[]> = {
  "\\Flagged": ["starred", "flagged", "unstarred", "unflagged"],
  "\\Seen": ["read", "unread", "seen", "unseen"],
};

/** Whether a search's query picks its hits by one of these flags (`is:starred` for \Flagged). */
export function searchDependsOnFlags(query: string, flags: readonly string[]): boolean {
  const words = flags.flatMap((f) => FLAG_WORDS[f] ?? []);
  if (words.length === 0) return false;
  return new RegExp(`(^|\\s)-?is:(${words.join("|")})(\\s|$)`, "i").test(query);
}

/**
 * One message's flags are changing: every loaded search result shows it at
 * once (as the folder's lists are patched).
 */
export function patchSearchFlags(
  queryClient: QueryClient,
  folder: string,
  uid: number,
  apply: (current: string[]) => string[],
): void {
  const patch = <T extends { uid: number; folder_name: string; flags: string }>(hit: T): T =>
    hit.uid === uid && hit.folder_name === folder
      ? { ...hit, flags: apply(hit.flags.split(/[ ,]+/).filter(Boolean)).join(",") }
      : hit;
  queryClient.setQueriesData<InfiniteData<SearchResponse>>({ queryKey: ["search"] }, (old) =>
    old?.pages ? { ...old, pages: old.pages.map((p) => ({ ...p, results: p.results.map(patch) })) } : old,
  );
  queryClient.setQueriesData<SearchResponse>({ queryKey: ["search-server"] }, (old) =>
    old?.results ? { ...old, results: old.results.map(patch) } : old,
  );
}

/**
 * One message's flags changed on the server: the searches are marked stale,
 * so the next one shown is fetched again (g s after s lists the message just
 * starred). A search on screen that picks its hits by the star (Starred) is
 * fetched again now; one by read or unread is not, or reading a message would
 * take its row from under the reader.
 */
export function staleSearchesAfterFlags(queryClient: QueryClient, flags: readonly string[]): void {
  const star = flags.filter((f) => f === "\\Flagged");
  for (const key of ["search", "search-server"]) {
    void queryClient.invalidateQueries({ queryKey: [key], refetchType: "none" });
    if (star.length === 0) continue;
    void queryClient.invalidateQueries({
      queryKey: [key],
      predicate: (q: Query) => searchDependsOnFlags(String(q.queryKey[1] ?? ""), star),
    });
  }
}
