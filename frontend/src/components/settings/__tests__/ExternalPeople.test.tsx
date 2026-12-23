import { fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import type { Person } from "@/types/externalPeople";
import { ExternalPeople } from "../sharing/ExternalPeople";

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

const active: Person = {
  id: "0123456789abcdef0123456789abcdef",
  name: "Bea Books",
  email: "books@example.net",
  status: "active",
  invited_at: 1_700_000_000,
  last_login_at: 1_700_100_000,
  invite_expires_at: null,
  shares: [{ id: "s1", file_id: 5, created_at: 1_700_000_000, last_access_at: null, tag_ids: [], show_fields: true, item: { id: 5, name: "Receipts", kind: "folder", file_type: "folder", size: 0, mime: "", modified_at: 1 } as never }],
  activity: [{ at: 1_700_100_000, event: "external_sign_in", detail: null }],
};
const invited: Person = { ...active, id: "fedcba9876543210fedcba9876543210", name: "Ivo", email: "ivo@example.net", status: "invited", last_login_at: null, shares: [], activity: [] };

describe("Settings → Sharing → People outside Rave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({ people: [active, invited], enabled: true });
  });

  it("shows each person's state, last sign-in and what they see", async () => {
    wrap(<ExternalPeople />);
    await screen.findByText("Bea Books <books@example.net>");
    expect(screen.getByText("Active")).toBeDefined();
    expect(screen.getByText("Invited")).toBeDefined();
    expect(screen.getByText("Never signed in")).toBeDefined();
    expect(screen.getByText("Sees: Receipts")).toBeDefined();
    expect(screen.getByText("Sees nothing of yours now")).toBeDefined();
  });

  it("turns a person off, sends the link again and removes after confirming", async () => {
    api.post.mockResolvedValue(active);
    api.del.mockResolvedValue({ ok: true, account_deleted: true });
    confirm.mockResolvedValue(true);
    wrap(<ExternalPeople />);
    await screen.findByText("Bea Books <books@example.net>");
    fireEvent.click(screen.getAllByRole("button", { name: "Turn off" })[0]);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/files/external-people/${active.id}/disable`, {}));
    fireEvent.click(screen.getAllByRole("button", { name: "Send link again" })[1]);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/files/external-people/${invited.id}/resend`, {}));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    await waitFor(() => expect(api.del).toHaveBeenCalledWith(`/files/external-people/${active.id}`));
  });

  it("is not shown when the feature is off and nobody was invited", async () => {
    api.get.mockResolvedValue({ people: [], enabled: false });
    const { container } = wrap(<ExternalPeople />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
