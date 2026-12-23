import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import type { ShareEntry } from "@/types/files";
import type { Person } from "@/types/externalPeople";
import { ExternalShareSection } from "../ExternalShareSection";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPut: api.put, apiPatch: vi.fn(), apiDelete: api.del, apiLinkUrl: (p: string) => p }));

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithIntl(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const person: Person = {
  id: "0123456789abcdef0123456789abcdef",
  name: "Bea Books",
  email: "books@example.net",
  status: "active",
  invited_at: 1_700_000_000,
  last_login_at: 1_700_100_000,
  invite_expires_at: null,
  shares: [{ id: "s1", file_id: 5, created_at: 1_700_000_000, last_access_at: null, tag_ids: ["t1"], show_fields: true }],
  activity: [],
};

const share: ShareEntry = { id: "s1", file_id: 5, login: "books@example.net", created_at: 1_700_000_000, last_access_at: null, external: true };

describe("Share dialog → Share with someone outside Rave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation((path: string) => {
      if (path === "/files/external-people") return Promise.resolve({ people: [person], enabled: true });
      if (path === "/tags") return Promise.resolve({ tags: [{ id: "t1", name: "Booked", color: "#00aa00" }, { id: "t2", name: "Paid", color: "#0000aa" }] });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
  });

  it("invites by name and address and never shows a link", async () => {
    api.post.mockResolvedValue({ person: { ...person, email: "new@example.net" }, sent: true });
    wrap(<ExternalShareSection item={{ id: 9, name: "Receipts" }} shares={[]} />);
    fireEvent.change(screen.getByTestId("share-external-name"), { target: { value: "New Person" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: " new@example.net " } });
    fireEvent.click(screen.getByRole("button", { name: /^Share$/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/files/9/external-shares", { name: "New Person", email: "new@example.net" }));
    expect(document.body.textContent).not.toMatch(/invite=/);
  });

  it("says why the invitation was not mailed when nothing can send it", async () => {
    api.post.mockResolvedValue({ person, sent: false, mailError: { code: "FILES_EXTERNAL_NO_SENDER" } });
    wrap(<ExternalShareSection item={{ id: 9, name: "Receipts" }} shares={[]} />);
    fireEvent.change(screen.getByTestId("share-external-name"), { target: { value: "Bea Books" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: "books@example.net" } });
    fireEvent.click(screen.getByRole("button", { name: /^Share$/ }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    const text = toast.warning.mock.calls[0][0] as string;
    expect(text).toContain("Shared with books@example.net, but the invitation could not be mailed: there is no server to send it through");
    expect(text).toContain("Send link again");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("gives the mail server's reason when sending failed", async () => {
    api.post.mockResolvedValue({ person, sent: false, mailError: { code: "FILES_EXTERNAL_MAIL_FAILED", detail: "Rejected by server: 550 relay denied." } });
    wrap(<ExternalShareSection item={{ id: 9, name: "Receipts" }} shares={[]} />);
    fireEvent.change(screen.getByTestId("share-external-name"), { target: { value: "Bea Books" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: "books@example.net" } });
    fireEvent.click(screen.getByRole("button", { name: /^Share$/ }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.warning.mock.calls[0][0]).toBe(
      "Shared with books@example.net, but the invitation could not be mailed: Rejected by server: 550 relay denied. Use Send link again in Settings → Sharing once mail works.",
    );
  });

  it("lists the person's share with its status and lets the owner pick allowed tags", async () => {
    api.put.mockResolvedValue({ tag_ids: ["t1", "t2"] });
    wrap(<ExternalShareSection item={{ id: 5, name: "Receipts" }} shares={[share]} />);
    const tags = await screen.findByTestId("share-external-tags");
    expect(screen.getByText("Active")).toBeDefined();
    expect(within(tags).getByRole("button", { name: "Booked" }).getAttribute("aria-pressed")).toBe("true");
    const paid = within(tags).getByRole("button", { name: "Paid" });
    expect(paid.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(paid);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/files/shares/s1/tags", { tag_ids: ["t1", "t2"] }));
  });

  it("lets the owner turn the document fields off for one share", async () => {
    api.put.mockResolvedValue({ show: false });
    wrap(<ExternalShareSection item={{ id: 5, name: "Receipts" }} shares={[share]} />);
    const row = await screen.findByTestId("share-external-fields");
    const sw = within(row).getByRole("switch", { name: "Show document fields" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/files/shares/s1/fields", { show: false }));
  });
});
