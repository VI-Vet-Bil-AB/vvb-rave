import { act, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "@/stores/useUiStore";

// The list's keyboard cursor (#156): drawn over the row, so it shows on
// unread, read, starred and selected rows in every layout.

const { mockUseMessages } = vi.hoisted(() => ({ mockUseMessages: vi.fn() }));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => {
    const size = estimateSize();
    return {
      getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * size, size })),
      getTotalSize: () => count * size,
    };
  },
}));

vi.mock("@/hooks/useMessages", () => ({
  useMessages: mockUseMessages,
  usePrefetchMessage: () => () => {},
  useMessage: () => ({ data: null, isPending: false }),
  useMessageByMessageId: () => ({ data: undefined, isPending: false }),
  useUpdateFlags: () => ({ mutate: vi.fn() }),
  useRefreshFolder: () => vi.fn(),
}));
vi.mock("@/hooks/useSearch", () => ({ useSearch: () => ({ data: undefined }) }));
vi.mock("@/hooks/useReplyToOpenMessage", () => ({ useReplyToOpenMessage: () => null }));
vi.mock("@/hooks/useLayoutPrefs", () => ({
  useLayoutPrefs: () => ({ setReadingPane: vi.fn(), setConversationView: vi.fn(), setMarkReadDelay: vi.fn() }),
}));
vi.mock("@/hooks/useShownQuickFilters", () => ({ useShownQuickFilters: () => [] }));
vi.mock("@/hooks/useFolderSources", () => ({
  useListScope: () => ({ year: null, source: null, filters: [] }),
  useListTitle: () => "Inbox",
  useFolderSources: () => ({ data: undefined }),
}));
vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({ data: { tags: [] } }),
  useTagMessages: () => ({ data: { messages: [], total_count: 0 }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }),
  useRemoveTagFromMessage: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/useCompose", () => ({
  useGetDraftAttachments: () => ({ data: null, isPending: false }),
  useOutboxList: () => ({ data: { entries: [] } }),
}));
vi.mock("@/hooks/useSwipeActions", () => ({
  useRowSwipe: () => ({ swipe: undefined, snoozeTarget: null, closeSnooze: () => {}, pickSnooze: () => {} }),
}));
vi.mock("@/hooks/useSnooze", () => ({
  DEFAULT_SNOOZED_FOLDER: "Snoozed",
  useSnoozedFolder: () => "Snoozed",
  useSnoozeTimes: () => new Map(),
}));
vi.mock("../BulkActionBar", () => ({ BulkActionBar: () => null }));
vi.mock("@/hooks/useSavedSearches", () => ({
  useSavedSearches: () => ({ data: [] }),
  useSaveSearch: () => ({ mutate: vi.fn() }),
  useDeleteSavedSearch: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/useAutocomplete", () => ({ useAutocomplete: () => ({ results: [], isLoading: false, error: null }) }));
vi.mock("@/hooks/useFolders", () => ({ useFolders: () => ({ data: { folders: [{ name: "INBOX" }] } }) }));
vi.mock("@/hooks/useRecentSearches", () => ({
  useRecentSearches: () => ({ data: [] }),
  useRememberSearch: () => vi.fn(),
  useForgetSearch: () => vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

// Expanded conversations' messages (none loaded here).
vi.mock("@/hooks/useConversationThreads", () => ({ useConversationThreads: () => new Map() }));
import { MessageList } from "../MessageList";
import { ConversationSubRow } from "../ConversationSubRow";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";

function message(uid: number, flags: string[] = ["\\Seen"]) {
  return {
    uid,
    folder_id: "inbox-token",
    folder_name: "INBOX",
    subject: `Subject ${uid}`,
    from_address: "sender@example.com",
    from_name: `Sender ${uid}`,
    to_addresses: "receiver@example.com",
    date: "2026-03-14T00:00:00Z",
    flags: flags.join(","),
    size: 1024,
    has_attachments: false,
    snippet: "Snippet",
    reaction: null,
    tags: [],
    thread_count: 1,
    unread_count: flags.includes("\\Seen") ? 0 : 1,
    fetched_from: null,
  };
}

/** 10 unread, 9 read, 8 starred and unread, 7 starred and read. */
const MESSAGES = [message(10, []), message(9), message(8, ["\\Flagged"]), message(7, ["\\Seen", "\\Flagged"])];

function setMessages(messages: ReturnType<typeof message>[], placeholder = false) {
  mockUseMessages.mockReturnValue({
    data: { pages: [{ messages, total_count: messages.length, syncing: false }] },
    isPending: false,
    isLoading: false,
    isFetching: false,
    isError: false,
    isPlaceholderData: placeholder,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  });
}

function Mail() {
  useKeyboardShortcuts();
  return <MessageList />;
}

const rowOf = (uid: number) => document.querySelector(`[data-row-uid="${uid}"]`) as HTMLElement;
const cursorRows = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".list-cursor")).map((el) => el.dataset.rowUid);
beforeEach(() => {
  vi.useFakeTimers();
  setMessages(MESSAGES);
  useUiStore.setState({
    viewMode: "mail",
    shortcutPreset: "gmail",
    activeFolder: "INBOX",
    activeTagId: null,
    readingPane: "off",
    density: "comfortable",
    listAvatarsWide: false,
    effectiveAnimationMode: "off",
    selectedMessageUid: null,
    listCursorUid: null,
    selectedMessageUids: [],
    bulkSelectMode: false,
    searchActive: false,
    searchQuery: "",
    shortcutsOpen: false,
    commandPaletteOpen: false,
  });
});

describe("the cursor is drawn over its row", () => {
  it("on unread, read, starred and selected rows, in comfortable and compact rows, with and without circles", () => {
    for (const density of ["comfortable", "compact"] as const) {
      for (const circles of [false, true]) {
        for (const uid of [10, 9, 8, 7]) {
          for (const selected of [false, true]) {
            act(() =>
              useUiStore.setState({
                density,
                listAvatarsWide: circles,
                listCursorUid: uid,
                selectedMessageUids: selected ? [uid] : [],
              }),
            );
            const { unmount } = render(<Mail />);
            const what = `${density} circles=${circles} uid=${uid} selected=${selected}`;
            // The frame is on the row's wrapper, over the row and its own background.
            expect(cursorRows(), what).toEqual([String(uid)]);
            expect(rowOf(uid).getAttribute("data-row-cursor"), what).toBe("true");
            // Not the old ring, which lay under the row's background.
            expect(rowOf(uid).className, what).not.toContain("ring-");
            unmount();
          }
        }
      }
    }
  });

  it("not while a message is open: the open row has its own highlight", () => {
    useUiStore.setState({ selectedMessageUid: 9 });
    render(<Mail />);
    expect(cursorRows()).toEqual([]);
  });

  it("a line of an expanded conversation shows it too", () => {
    const line = { ...message(5), message_id: "<m5@example.com>", in_reply_to: null, cc_addresses: "" };
    render(
      <ConversationSubRow
        message={line}
        activeFolder="INBOX"
        isSelected={false}
        isCursor
        density="comfortable"
        mobile={false}
        onOpen={() => {}}
      />,
    );
    const row = document.querySelector('[data-testid="conversation-sub-row"]') as HTMLElement;
    expect(row.classList.contains("list-cursor")).toBe(true);
    expect(row.className).not.toContain("ring-");
  });

  it("is an overlay in the accent colour, above the row's background (app/globals.css)", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const rule = css.slice(css.indexOf(".list-cursor::after"), css.indexOf("}", css.indexOf(".list-cursor::after")));
    expect(rule).toContain("position: absolute");
    expect(rule).toContain("inset: 0");
    expect(rule).toContain("z-index: 1");
    expect(rule).toContain("pointer-events: none");
    expect(rule).toMatch(/box-shadow:\s*inset 4px 0 0 var\(--list-cursor\),\s*inset 0 0 0 2px var\(--list-cursor\)/);
  });
});
