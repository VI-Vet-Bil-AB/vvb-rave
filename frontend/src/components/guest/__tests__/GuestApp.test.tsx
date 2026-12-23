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

function signedIn() {
  api.accounts.mockResolvedValue({ accounts: [guest] });
  api.get.mockImplementation((path: string) => {
    if (path === "/external/me") return Promise.resolve({ email: guest.email, name: "Bea Books", shared_by: ["alice@example.com"], last_login_at: 1_700_600_000, previous_login_at: 1_700_400_000 });
    if (path === "/files/shared-with-me") return Promise.resolve({ items: [{ id: "s1", owner: "alice@example.com", created_at: 1, item: folder }] });
    if (path === "/files/shared-with-me/s1") return Promise.resolve({ owner: "alice@example.com", item: folder, path: [{ id: 5, name: "Receipts" }], items: [a, b], total: 2 });
    if (path === "/files/shared-with-me/s1/marks") return Promise.resolve({ allowed_tags: [{ id: "t1", name: "Booked", color: "#00aa00" }], tags: { "6": ["t1"] }, new: [7], seen: [], since: 1_700_400_000 });
    if (path === "/files/shared-with-me/s1/new") return Promise.resolve({ since: 1_700_400_000, items: [b] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

describe("The page of people outside Rave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    wrap(<GuestApp />);
    fireEvent.click(await screen.findByRole("button", { name: /Receipts/ }));
    const list = await screen.findByTestId("guest-files");
    await screen.findByTestId("guest-new-badge");
    const rows = within(list).getAllByRole("listitem");
    expect(within(rows[1]).getByTestId("guest-new-badge")).toBeDefined();
    expect(within(rows[0]).queryByTestId("guest-new-badge")).toBeNull();
    // The allowed tag, set on january and not on february.
    expect(within(rows[0]).getByRole("button", { name: "Booked" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(rows[1]).getByRole("button", { name: "Booked" }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/files/shared-with-me/s1/tags/t1?file=7", {}));
    // A download marks the file seen.
    const link = within(rows[1]).getByRole("link", { name: "Download" });
    expect(link.getAttribute("href")).toBe("/api/files/shared-with-me/s1/content?file=7");
    fireEvent.click(link);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/files/shared-with-me/s1/seen", { file_ids: [7], seen: true }));
    fireEvent.click(screen.getByTestId("guest-only-new"));
    await waitFor(() => expect(within(screen.getByTestId("guest-files")).getAllByRole("listitem")).toHaveLength(1));
    // Nothing of the mail app.
    expect(screen.queryByText(/Inbox/)).toBeNull();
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
