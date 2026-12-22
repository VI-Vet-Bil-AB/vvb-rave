import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useUiStore } from "@/stores/useUiStore";
import { useAuthStore } from "@/stores/useAuthStore";
import type { SharingOverview } from "@/hooks/useSharing";
import { SharingSettings } from "../sharing/SharingSettings";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPut: vi.fn(), apiPatch: vi.fn(), apiDelete: api.del, apiLinkUrl: (p: string) => p }));
const confirm = vi.hoisted(() => vi.fn());
vi.mock("@/components/shared/confirmStore", async (orig) => ({
  ...(await orig<typeof import("@/components/shared/confirmStore")>()),
  confirmDialog: confirm,
  useConfirm: () => confirm,
}));

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithIntl(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const overview: SharingOverview = {
  with_me: [
    { kind: "mailbox", id: "4", name: "Info", owner: "info@example.com", level: "edit", raw_level: "send", people_count: 0, available: true, place: "shared/info@example.com" },
    { kind: "calendar", id: "0123456789abcdef0123456789abcdef", name: "Team", owner: "Bob", level: "view", raw_level: "read", people_count: 0, available: true },
    { kind: "files", id: "s1", name: "Plans", owner: "carol@example.com", level: "view", raw_level: "read", people_count: 0, created_at: 1_700_000_000, available: true, place: "folder" },
  ],
  by_me: [
    {
      kind: "calendar",
      id: "7",
      name: "Family",
      people: [
        { id: "a", who: "bob@example.com", level: "edit", raw_level: "write" },
        { id: "b", who: "carol@example.com", level: "busy", raw_level: "freebusy" },
      ],
      people_count: 2,
      available: true,
    },
  ],
  links: [],
  files_sharing: true,
  public_links: true,
  custom_server: false,
};

function setup(o: SharingOverview = overview, { chat = false, admin = false } = {}) {
  useAuthStore.setState({ accounts: [{ id: "1", email: "alice@example.com", imapHost: "", smtpHost: "", isAdmin: admin }], activeAccountId: "1" });
  api.get.mockImplementation((path: string) => {
    if (path === "/sharing") return Promise.resolve(o);
    if (path === "/health") return Promise.resolve({ status: "ok", capabilities: ["files", "files_sharing", "files_public_links"] });
    if (path === "/chat/state") return Promise.resolve(chat ? { mode: "internal", connected: true, user_id: "@alice:chat.example.com" } : { mode: null, connected: false });
    if (path === "/calendar/calendars") return Promise.resolve({ own: [{ id: 7, uid: "u7", name: "Family", color: "blue", default: false, position: 0, members: 2 }], shared_with_me: [] });
    if (path === "/tasks/lists") return Promise.resolve({ lists: [] });
    if (path === "/tasks/boards/invites") return Promise.resolve({ invites: [] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
  return wrap(<SharingSettings />);
}

describe("Settings → Sharing (#194)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiStore.setState({ viewMode: "settings", settingsTab: "sharing", calendarFocus: null, filesPlace: null });
  });

  it("lists what is shared with the user by kind, mailboxes saying to ask an administrator", async () => {
    setup();
    await screen.findAllByTestId("shared-with-me-row");
    const rows = within(document.getElementById("setting-shared-with-me")!).getAllByTestId("shared-with-me-row");
    expect(rows.map((r) => r.dataset.kind)).toEqual(["mailbox", "calendar", "files"]);
    expect(rows[0].textContent).toContain("info@example.com · Can edit · Ask an administrator to remove you");
    expect(within(rows[0]).queryByRole("button", { name: /Leave/ })).toBeNull();
    expect(rows[1].textContent).toContain("Bob · Can view");
    expect(within(rows[2]).getByRole("button", { name: "Remove Plans from my list" })).toBeDefined();
  });

  it("opens a shared mailbox's folder and points the calendar at a shared calendar", async () => {
    setup();
    const rows = await screen.findAllByTestId("shared-with-me-row");
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Open" }));
    expect(useUiStore.getState().viewMode).toBe("mail");
    expect(useUiStore.getState().activeFolder).toBe("shared/info@example.com");
    fireEvent.click(within(rows[1]).getByRole("button", { name: "Open" }));
    expect(useUiStore.getState().viewMode).toBe("calendar");
    expect(useUiStore.getState().calendarFocus).toBe("share:0123456789abcdef0123456789abcdef");
  });

  it("shows who has the user's calendar and stops sharing it with everyone after asking", async () => {
    api.del.mockResolvedValue({ removed: 2 });
    confirm.mockResolvedValue(true);
    setup();
    const row = await screen.findByTestId("what-i-share-row");
    expect(row.textContent).toContain("bob@example.com (Can edit), carol@example.com (Busy times only)");
    fireEvent.click(within(row).getByRole("button", { name: "Stop sharing Family" }));
    await waitFor(() => expect(api.del).toHaveBeenCalledWith("/calendar/calendars/7/members"));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Stop sharing Family?", destructive: true }));
  });

  it("says nothing is shared yet, and where each kind is shared from", async () => {
    setup({ ...overview, with_me: [], by_me: [] });
    expect(await screen.findByTestId("shared-with-me-empty")).toBeDefined();
    expect(screen.getByTestId("what-i-share-empty")).toBeDefined();
    expect(document.getElementById("setting-public-links")?.textContent).toContain("No public links.");
    await waitFor(() => expect(document.getElementById("setting-file-sharing")).not.toBeNull());
    // No chat on this server: boards say so instead of disappearing.
    expect(document.getElementById("setting-board-sharing")?.textContent).toContain("Sharing boards needs chat: ask your administrator to turn chat on.");
    expect(document.getElementById("sharing-how-mailbox")?.textContent).toContain("An administrator gives access to shared mailboxes.");
  });

  it("takes an administrator to the shared mailboxes under Users", async () => {
    setup(overview, { admin: true });
    fireEvent.click(await screen.findByTestId("sharing-admin-mailboxes"));
    expect(useUiStore.getState().settingsTab).toBe("users");
  });
});
