import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { ApiRequestError } from "@/lib/apiErrors";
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
      if (path === "/auth/external/invitation") return Promise.resolve({ valid: true, email: "books@example.net", name: "Bea Books", invited_by: ["Alice Example (alice@example.com)"], password_set: false, min_password: 10 });
      if (path === "/auth/external/onboard") return Promise.resolve({ ok: true });
      return Promise.reject(new Error(path));
    });
    signedIn();
    wrap(<GuestApp />);
    expect(window.location.hash).toBe("");
    const form = await screen.findByTestId("guest-onboard");
    expect(screen.getByText("Welcome, Bea Books")).toBeDefined();
    expect(screen.getByText("Alice Example (alice@example.com) shared files with you. Choose a password to see them.")).toBeDefined();
    expect(screen.getByText("You sign in with books@example.net.")).toBeDefined();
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

  it("says what is wrong with the password on save instead of a button that does nothing", async () => {
    window.history.replaceState(null, "", "/guest#invite=" + "b".repeat(43));
    api.post.mockImplementation((path: string) => {
      if (path === "/auth/external/invitation") return Promise.resolve({ valid: true, email: "books@example.net", name: "Bea Books", invited_by: ["Alice Example (alice@example.com)"], password_set: false, min_password: 10 });
      if (path === "/auth/external/onboard") return Promise.resolve({ ok: true });
      return Promise.reject(new Error(path));
    });
    signedIn();
    wrap(<GuestApp />);
    const form = await screen.findByTestId("guest-onboard");
    const save = within(form).getByRole("button", { name: "Save and sign in" });
    expect(within(form).getByText("At least 10 characters.")).toBeDefined();
    // Nine characters, twice: the button still works and says why not.
    fireEvent.change(within(form).getByLabelText("Choose a password"), { target: { value: "ninechars" } });
    expect(within(form).getByText("9 characters of at least 10.")).toBeDefined();
    fireEvent.change(within(form).getByLabelText("Repeat the password"), { target: { value: "ninechars" } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    expect(within(form).getByRole("alert").textContent).toBe("Too short: 9 characters, at least 10 needed.");
    expect(within(form).getByLabelText("Choose a password").getAttribute("aria-invalid")).toBe("true");
    expect(api.post).not.toHaveBeenCalledWith("/auth/external/onboard", expect.anything());
    // Long enough but not the same.
    fireEvent.change(within(form).getByLabelText("Choose a password"), { target: { value: "ninechars1" } });
    fireEvent.click(save);
    expect(within(form).getByRole("alert").textContent).toBe("The passwords are not the same.");
    expect(api.post).not.toHaveBeenCalledWith("/auth/external/onboard", expect.anything());
    fireEvent.change(within(form).getByLabelText("Repeat the password"), { target: { value: "ninechars1" } });
    fireEvent.click(save);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/external/onboard", { token: "b".repeat(43), password: "ninechars1" }));
  });

  it("shows the link as not working when it ran out meanwhile, and a server not reached as such", async () => {
    window.history.replaceState(null, "", "/guest#invite=" + "c".repeat(43));
    let reachable = false;
    api.post.mockImplementation((path: string) => {
      if (path === "/auth/external/invitation") return reachable ? Promise.resolve({ valid: true, email: "books@example.net", name: "Bea Books", invited_by: [], min_password: 10 }) : Promise.reject(new TypeError("Failed to fetch"));
      if (path === "/auth/external/onboard") return Promise.reject(new ApiRequestError({ code: "FILES_EXTERNAL_INVITE_INVALID", message: "This link does not work any more" }, 400));
      return Promise.reject(new Error(path));
    });
    api.accounts.mockResolvedValue({ accounts: [] });
    wrap(<GuestApp />);
    expect(await screen.findByText("Could not open the link")).toBeDefined();
    expect(screen.queryByText("This link does not work")).toBeNull();
    reachable = true;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const form = await screen.findByTestId("guest-onboard");
    expect(screen.getByText("Files were shared with you. Choose a password to see them.")).toBeDefined();
    fireEvent.change(within(form).getByLabelText("Choose a password"), { target: { value: "long enough pw" } });
    fireEvent.change(within(form).getByLabelText("Repeat the password"), { target: { value: "long enough pw" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save and sign in" }));
    expect(await screen.findByText("This link does not work")).toBeDefined();
    expect(screen.getByRole("button", { name: "Go to sign-in" })).toBeDefined();
  });

  it("checks the password change in the settings on save, too", async () => {
    signedIn();
    api.post.mockResolvedValue({ ok: true });
    wrap(<GuestApp />);
    await screen.findByTestId("guest-shares");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const pw = await screen.findByTestId("guest-password");
    const save = within(pw).getByRole("button", { name: "Change password" });
    fireEvent.change(within(pw).getByLabelText("New password"), { target: { value: "short" } });
    fireEvent.change(within(pw).getByLabelText("Repeat the password"), { target: { value: "short" } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    const alerts = within(pw).getAllByRole("alert").map((a) => a.textContent);
    expect(alerts).toEqual(["Enter your current password.", "Too short: 5 characters, at least 10 needed."]);
    expect(api.post).not.toHaveBeenCalledWith("/external/password", expect.anything());
  });

  it("sends a browser signed in to a mailbox to the mail app", async () => {
    api.accounts.mockResolvedValue({ accounts: [{ id: "1", email: "alice@example.com", imapHost: "", smtpHost: "" }] });
    wrap(<GuestApp />);
    expect(await screen.findByText("You are signed in to mail")).toBeDefined();
  });
});
