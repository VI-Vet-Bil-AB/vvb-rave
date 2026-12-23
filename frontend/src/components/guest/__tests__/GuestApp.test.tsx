import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { GuestApp } from "../GuestApp";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn(), accounts: vi.fn() }));
vi.mock("@/lib/api", () => ({
  apiGet: api.get,
  apiPost: api.post,
  apiPut: api.put,
  apiPatch: vi.fn(),
  apiDelete: api.del,
  apiLinkUrl: (p: string) => `/api${p}`,
  fetchAccounts: api.accounts,
}));

let client: QueryClient;

function wrap(ui: ReactNode) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithIntl(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const guest = { id: "g1", email: "books@example.net", imapHost: "", smtpHost: "", external: true };
const folder = { id: 5, name: "Receipts", kind: "folder", file_type: "folder", size: 0, mime: "", modified_at: 1_700_000_000 };
const a = { id: 6, name: "january.pdf", kind: "file", file_type: "pdf", size: 1200, mime: "application/pdf", modified_at: 1_700_000_000 };
const b = { id: 7, name: "february.pdf", kind: "file", file_type: "pdf", size: 1300, mime: "application/pdf", modified_at: 1_700_500_000 };

const report = { id: 9, name: "report.pdf", kind: "file", file_type: "pdf", size: 900, mime: "application/pdf", modified_at: 1_700_000_000 };
const folderShare = { id: "s1", owner: "alice@example.com", created_at: 1, item: folder };
const fileShare = { id: "s2", owner: "alice@example.com", created_at: 2, item: report };

/** Signed in, with these shares (by default a folder and a file, so the page starts at *Shared with you*). */
function signedIn(shares: object[] = [folderShare, fileShare]) {
  api.accounts.mockResolvedValue({ accounts: [guest] });
  api.get.mockImplementation((path: string) => {
    if (path === "/external/me") return Promise.resolve({ email: guest.email, name: "Bea Books", shared_by: ["alice@example.com"], last_login_at: 1_700_600_000, previous_login_at: 1_700_400_000 });
    if (path === "/health") return Promise.resolve({ status: "ok", capabilities: [] });
    if (path === "/files/shared-with-me") return Promise.resolve({ items: shares });
    if (path.startsWith("/files/shared-with-me/s1/items?"))
      return Promise.resolve({ path: [{ id: 5, name: "Receipts" }], items: [a, b].map((x) => ({ ...x, etag: `e${x.id}`, created_at: 1 })), total: 2, fields: true });
    if (path.startsWith("/files/shared-with-me/s1/marks")) return Promise.resolve({ allowed_tags: [{ id: "t1", name: "Booked", color: "#00aa00" }], tags: { "6": ["t1"] }, new: [7], seen: [], since: 1_700_400_000 });
    if (path === "/files/shared-with-me/s1/new") return Promise.resolve({ since: 1_700_400_000, items: [b] });
    if (path === "/files/shared-with-me/s1/filters") return Promise.resolve({ fields: true, correspondents: [], types: [], tags: [] });
    if (path.startsWith("/files/shared-with-me/s1/search?"))
      return Promise.resolve({ items: [{ ...a, etag: "e6", created_at: 1, path: "Receipts", snippet: "paid in january", snippet_highlights: [[0, 4]] }], total: 1, fields: true });
    if (path.startsWith("/files/shared-with-me/s1/zip?")) return Promise.resolve({ files: 2, bytes: 2500, name: "Receipts.zip" });
    if (path === "/external/sessions") return Promise.resolve({ sessions: [{ id: "x1", user_agent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0", created_at: 1_700_000_000, last_active: 1_700_600_000, current: true }, { id: "x2", user_agent: "", created_at: 1_699_000_000, last_active: 1_699_500_000, current: false }] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const row = (name: string) => screen.getAllByTestId("file-row").find((r) => within(r).getByTestId("file-name").textContent === name)!;

describe("The page of people outside Rave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, "", "/guest");
  });

  it("signs in with email and password on its own endpoint", async () => {
    api.accounts.mockResolvedValueOnce({ accounts: [] });
    api.post.mockResolvedValue({ ok: true });
    wrap(<GuestApp />);
    const form = await screen.findByTestId("guest-signin");
    fireEvent.change(within(form).getByLabelText("Email address"), { target: { value: "books@example.net" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "correct horse battery" } });
    api.accounts.mockResolvedValue({ accounts: [] });
    fireEvent.click(within(form).getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/auth/external/login", { email: "books@example.net", password: "correct horse battery" }),
    );
  });

  it("takes the invitation token out of the address and sets a password", async () => {
    window.history.replaceState(null, "", "/guest#invite=" + "a".repeat(43));
    api.post.mockImplementation((path: string) => {
      if (path === "/auth/external/invitation") return Promise.resolve({ valid: true, email: "books@example.net", name: "Bea Books", invited_by: ["alice@example.com"], password_set: false, min_password: 10 });
      if (path === "/auth/external/onboard") return Promise.resolve({ ok: true });
      return Promise.reject(new Error(path));
    });
    signedIn();
    wrap(<GuestApp />);
    expect(window.location.hash).toBe("");
    const form = await screen.findByTestId("guest-onboard");
    expect(screen.getByText("Welcome, Bea Books")).toBeDefined();
    fireEvent.change(within(form).getByLabelText("Choose a password"), { target: { value: "long enough pw" } });
    fireEvent.change(within(form).getByLabelText("Repeat the password"), { target: { value: "long enough pw" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save and sign in" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/external/onboard", { token: "a".repeat(43), password: "long enough pw" }));
    await screen.findByTestId("guest-shares");
  });

  it("shows only the shared files: New marks, allowed tags, seen on download, new since last visit", async () => {
    signedIn();
    api.put.mockResolvedValue({ ok: true });
    api.post.mockResolvedValue({ ok: true });
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    wrap(<GuestApp />);
    fireEvent.click(await screen.findByRole("button", { name: /Receipts/ }));
    await screen.findByTestId("guest-share");
    expect(window.location.search).toBe("?share=s1");
    await screen.findByTestId("guest-new-badge");
    expect(within(row("february.pdf")).getByTestId("guest-new-badge")).toBeDefined();
    expect(within(row("january.pdf")).queryByTestId("guest-new-badge")).toBeNull();
    // The allowed tag, from the row's menu: set on january, not on february.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Actions for february.pdf" }), { button: 0, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add the tag Booked" }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/files/shared-with-me/s1/tags/t1?file=7", {}));
    // A download marks the file seen.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Actions for february.pdf" }), { button: 0, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Download" }));
    expect((clicks.mock.contexts.at(-1) as HTMLAnchorElement).getAttribute("href")).toBe("/api/files/shared-with-me/s1/content?file=7");
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/files/shared-with-me/s1/seen", { file_ids: [7], seen: true }));
    fireEvent.click(screen.getByTestId("guest-only-new"));
    await waitFor(() => expect(screen.getAllByTestId("file-row")).toHaveLength(1));
    // Nothing of the mail app.
    expect(screen.queryByText(/Inbox/)).toBeNull();
    clicks.mockRestore();
  });

  it("opens the only shared folder at once, and keeps it in the address", async () => {
    signedIn([folderShare]);
    wrap(<GuestApp />);
    await screen.findByTestId("guest-share");
    expect(window.location.search).toBe("?share=s1");
    expect(screen.queryByTestId("guest-shares")).toBeNull();
    await waitFor(() => expect(screen.getAllByTestId("file-row")).toHaveLength(2));
    // Back still leads to Shared with you.
    fireEvent.click(screen.getByTestId("guest-back"));
    await screen.findByTestId("guest-shares");
    expect(window.location.search).toBe("");
  });

  it("starts at Shared with you with one shared file, or when the address names a place", async () => {
    signedIn([fileShare]);
    wrap(<GuestApp />);
    await screen.findByTestId("guest-shares");
    expect(window.location.search).toBe("");
  });

  it("selects files for one zip, searches the share, and switches to the grid", async () => {
    signedIn();
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    window.history.replaceState(null, "", "/guest?share=s1");
    wrap(<GuestApp />);
    await waitFor(() => expect(screen.getAllByTestId("file-row")).toHaveLength(2));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    const bar = await screen.findByTestId("guest-selection-bar");
    fireEvent.click(within(bar).getByTestId("guest-download-zip"));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/files/shared-with-me/s1/zip?files=6,7&check=1"));
    await waitFor(() => expect((clicks.mock.contexts.at(-1) as HTMLAnchorElement).getAttribute("href")).toBe("/api/files/shared-with-me/s1/zip?files=6,7"));
    fireEvent.change(screen.getByTestId("guest-search"), { target: { value: "january" } });
    await screen.findByTestId("guest-search-count");
    expect(api.get.mock.calls.some(([p]) => String(p).startsWith("/files/shared-with-me/s1/search?") && String(p).includes("q=january"))).toBe(true);
    expect(screen.getAllByTestId("file-row")).toHaveLength(1);
    fireEvent.change(screen.getByTestId("guest-search"), { target: { value: "" } });
    await waitFor(() => expect(screen.getAllByTestId("file-row")).toHaveLength(2));
    fireEvent.click(screen.getByTestId("guest-view-grid"));
    await waitFor(() => expect(screen.queryByTestId("file-table")).toBeNull());
    // The order is set in the grid too, and kept with the view.
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "size" } });
    fireEvent.click(screen.getByRole("button", { name: "Ascending" }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/files/shared-with-me/s1/items?sort=size&desc=1", expect.anything()));
    expect(JSON.parse(localStorage.getItem("rav-guest-view:books@example.net") ?? "{}")).toEqual({ view: "grid", sort: "size", order: "desc" });
    clicks.mockRestore();
  });

  it("has settings for language, theme and password, and signs out", async () => {
    signedIn();
    api.post.mockResolvedValue({ ok: true });
    wrap(<GuestApp />);
    await screen.findByTestId("guest-shares");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const settings = await screen.findByTestId("guest-settings");
    expect(within(settings).getByLabelText("Language")).toBeDefined();
    expect(within(settings).getByLabelText("Theme")).toBeDefined();
    expect(within(settings).getByLabelText("Date format")).toBeDefined();
    // Their own browsers, this one marked.
    const devices = await within(settings).findAllByTestId("guest-device");
    expect(devices).toHaveLength(2);
    expect(within(devices[0]).getByText("This device")).toBeDefined();
    const pw = within(settings).getByTestId("guest-password");
    fireEvent.change(within(pw).getByLabelText("Current password"), { target: { value: "old password 1" } });
    fireEvent.change(within(pw).getByLabelText("New password"), { target: { value: "new password 22" } });
    fireEvent.change(within(pw).getByLabelText("Repeat the password"), { target: { value: "new password 22" } });
    fireEvent.click(within(pw).getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/external/password", { current_password: "old password 1", new_password: "new password 22" }));
    expect(client.getQueryCache().getAll().length).toBeGreaterThan(0);
    api.accounts.mockResolvedValue({ accounts: [] });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/logout", {}));
    // Nothing of theirs is kept for whoever signs in next in this browser.
    await screen.findByText("You are signed out.");
    expect(client.getQueryCache().find({ queryKey: ["files", "shared-with-me"] })).toBeUndefined();
  });

  it("sends a browser signed in to a mailbox to the mail app", async () => {
    api.accounts.mockResolvedValue({ accounts: [{ id: "1", email: "alice@example.com", imapHost: "", smtpHost: "" }] });
    wrap(<GuestApp />);
    expect(await screen.findByText("You are signed in to mail")).toBeDefined();
  });
});
