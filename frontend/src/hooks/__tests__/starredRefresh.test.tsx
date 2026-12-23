import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";

// A message starred (or unstarred) with s, the star, a swipe or the row menu
// shows in Starred (g s, a search for is:starred) without a reload, also when
// Starred was shown a moment before and is still in the cache (#156).

/** What the server has starred, as (folder, uid). */
const server = vi.hoisted(() => ({ starred: new Set<string>(), searches: [] as string[] }));

const hitOf = (key: string) => {
  const [folder, uid] = key.split(":");
  return {
    uid: Number(uid),
    folder_id: `${folder}-id`,
    folder_name: folder,
    score: 1,
    subject: `Subject ${uid}`,
    from_address: "alice@example.com",
    from_name: "Alice",
    to_addresses: "",
    date: "2026-03-14T00:00:00Z",
    date_epoch: 1_773_446_400 - Number(uid),
    flags: server.starred.has(key) ? "\\Seen,\\Flagged" : "\\Seen",
    has_attachments: false,
    snippet: "",
    tags: [],
    attachment_match: null,
    highlights: { subject: [], from_name: [], from_address: [], snippet: [] },
  };
};

vi.mock("@/lib/api", () => ({
  apiGet: vi.fn(),
  apiPatch: vi.fn(async (url: string, body: { flags: string[]; add: boolean }) => {
    const m = /\/messages\/([^/]+)-id\/(\d+)\/flags$/.exec(url);
    if (m && body.flags.includes("\\Flagged")) {
      const key = `${decodeURIComponent(m[1])}:${m[2]}`;
      if (body.add) server.starred.add(key);
      else server.starred.delete(key);
    }
    return {};
  }),
  apiPost: vi.fn(async (url: string, body: { q: string }) => {
    if (url !== "/search") return {};
    server.searches.push(body.q);
    const keys = body.q === "is:starred" ? [...server.starred] : ["INBOX:1", "INBOX:2"];
    return { results: keys.map(hitOf), total_count: keys.length, server_search: false };
  }),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));

vi.mock("@/lib/ws-context", () => ({
  useWsStatus: () => ({ status: "connected", failCount: 0 }),
}));

import { useUpdateFlags } from "../useMessages";
import { useSearch } from "../useSearch";
import { searchDependsOnFlags } from "@/lib/searchCache";

function setup() {
  // The app's staleTime: Starred seen a moment ago is not fetched again by itself.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  queryClient.setQueryData(["folders"], {
    folders: [
      { name: "INBOX", id: "INBOX-id" },
      { name: "Work", id: "Work-id" },
    ],
  });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
  return { queryClient, wrapper };
}

const uids = (data: { pages: { results: { folder_name: string; uid: number }[] }[] } | undefined) =>
  data?.pages.flatMap((p) => p.results.map((r) => `${r.folder_name}:${r.uid}`)) ?? [];

beforeEach(() => {
  server.starred = new Set(["Work:1"]);
  server.searches = [];
});

describe("Starred follows the star", () => {
  it("s in the inbox, then g s: the message just starred is listed", async () => {
    const { wrapper } = setup();
    // Starred, shown a moment before: cached.
    const before = renderHook(() => useSearch("is:starred"), { wrapper });
    await waitFor(() => expect(uids(before.result.current.data)).toEqual(["Work:1"]));
    before.unmount();

    // s on a row of the inbox.
    const flags = renderHook(() => useUpdateFlags(), { wrapper });
    await act(async () => {
      await flags.result.current.mutateAsync({ folder: "INBOX", uid: 2, flags: ["\\Flagged"], add: true });
    });

    // g s
    const after = renderHook(() => useSearch("is:starred"), { wrapper });
    await waitFor(() => expect(uids(after.result.current.data).sort()).toEqual(["INBOX:2", "Work:1"]));
  });

  it("Starred on screen is fetched again when a star changes; a search for words only shows the new star", async () => {
    const { wrapper } = setup();
    const starredView = renderHook(() => useSearch("is:starred"), { wrapper });
    const words = renderHook(() => useSearch("invoice"), { wrapper });
    await waitFor(() => expect(uids(starredView.result.current.data)).toEqual(["Work:1"]));
    await waitFor(() => expect(uids(words.result.current.data)).toEqual(["INBOX:1", "INBOX:2"]));
    const wordSearches = () => server.searches.filter((q) => q === "invoice").length;
    const before = wordSearches();

    const flags = renderHook(() => useUpdateFlags(), { wrapper });
    await act(async () => {
      await flags.result.current.mutateAsync({ folder: "INBOX", uid: 1, flags: ["\\Flagged"], add: true });
    });
    // Starred is fetched again, with it.
    await waitFor(() => expect(uids(starredView.result.current.data).sort()).toEqual(["INBOX:1", "Work:1"]));
    // The search for words shows the star on its hit, not fetched again while on screen.
    expect(words.result.current.data?.pages[0].results[0].flags.split(",")).toContain("\\Flagged");
    expect(wordSearches()).toBe(before);

    // Unstarring takes it out of Starred again.
    await act(async () => {
      await flags.result.current.mutateAsync({ folder: "Work", uid: 1, flags: ["\\Flagged"], add: false });
    });
    await waitFor(() => expect(uids(starredView.result.current.data)).toEqual(["INBOX:1"]));
  });

  it("reading a message does not fetch the search on screen again (its row stays under the reader)", async () => {
    const { wrapper } = setup();
    const unread = renderHook(() => useSearch("is:unread"), { wrapper });
    await waitFor(() => expect(unread.result.current.data).toBeDefined());
    const count = server.searches.length;
    const flags = renderHook(() => useUpdateFlags(), { wrapper });
    await act(async () => {
      await flags.result.current.mutateAsync({ folder: "INBOX", uid: 1, flags: ["\\Seen"], add: true });
    });
    expect(server.searches.length).toBe(count);
  });

  it("knows which searches a flag decides", () => {
    expect(searchDependsOnFlags("is:starred", ["\\Flagged"])).toBe(true);
    expect(searchDependsOnFlags("from:alice@example.com -is:flagged", ["\\Flagged"])).toBe(true);
    expect(searchDependsOnFlags("is:starred", ["\\Seen"])).toBe(false);
    expect(searchDependsOnFlags("starred", ["\\Flagged"])).toBe(false);
    expect(searchDependsOnFlags("is:unread", ["\\Seen"])).toBe(true);
  });
});
