import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "@/types/identity";
import { useUiStore } from "@/stores/useUiStore";
import { renderWithIntl } from "@/test/intl";
import { AccountsOverview, type OverviewRow } from "../AccountsOverview";

const h = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  capabilities: ["pgp"] as string[],
  keys: [] as { id: string; identity_id: number | null; fingerprint: string; public_key: string; created_at: number }[],
}));
vi.mock("@/lib/api", () => ({ apiGet: h.get, apiPost: vi.fn(), apiPut: h.put, apiDelete: vi.fn() }));
// The user IDs each key carries (read in the PGP worker in the app).
const USER_IDS: Record<string, string[]> = {
  "HOME-PUB": ["Anna <anna@example.com>"],
  "WORK-PUB": ["Anna Work <anna@work.example>"],
};
vi.mock("@/lib/pgp/client", () => ({
  keyUserIds: async (armored: string) => {
    const userIds = USER_IDS[armored] ?? [];
    return { userIds, emails: userIds.map((u) => u.replace(/.*<(.*)>/, "$1").toLowerCase()) };
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The signature editor is not what is tested here.
vi.mock("next/dynamic", () => ({ default: () => () => null }));

const identity = (id: number, email: string): Identity => ({
  id,
  display_name: "Anna",
  email,
  signature_html: "",
  is_default: id === 10,
  created_at: "",
  updated_at: "",
  account_id: null,
  reply_to: "",
  smtp: null,
});
const rows: OverviewRow[] = [
  { identity: identity(10, "anna@example.com"), receivesIn: "Mailbox" },
  { identity: identity(11, "support@example.com"), receivesIn: "Mailbox" },
  { identity: identity(12, "other@example.com"), receivesIn: "Mailbox" },
];
// Newest first, as GET /pgp/keys lists them.
const HOME = { id: "home", identity_id: null, fingerprint: "0123456789ABCDEF0123456789ABCDEF11112222", public_key: "HOME-PUB", created_at: 2 };
const WORK = { id: "work", identity_id: 11, fingerprint: "FEDCBA9876543210FEDCBA9876543210AAAABBBB", public_key: "WORK-PUB", created_at: 1 };

function renderOverview(locale: "en" | "sv" = "en") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (
    <QueryClientProvider client={client}>
      <AccountsOverview rows={rows} receiveOptions={[]} />
    </QueryClientProvider>
  );
  return locale === "en" ? render(ui) : renderWithIntl(ui, { locale });
}

const open = (email: string) => fireEvent.click(screen.getByRole("button", { name: `Edit ${email}` }));
const line = () => screen.getByTestId("address-pgp");

beforeEach(() => {
  h.capabilities = ["pgp"];
  h.keys = [HOME, WORK];
  h.get.mockImplementation(async (path: string) => {
    if (path === "/health") return { status: "ok", capabilities: h.capabilities };
    if (path === "/pgp/keys") return { keys: h.keys };
    throw new Error(`unexpected GET ${path}`);
  });
  // The server keeps the assignment: the keys read again have it.
  h.put.mockImplementation(async (path: string, body: { identity_id: number | null }) => {
    const id = path.split("/")[3];
    h.keys = h.keys.map((k) => (k.id === id ? { ...k, identity_id: body.identity_id } : k));
    return { status: "updated" };
  });
});

afterEach(() => {
  h.get.mockReset();
  h.put.mockReset();
});

describe("Accounts → Addresses: the PGP key of each address", () => {
  it("marks addresses with a key of their own, by user ID or assigned", async () => {
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId("address-pgp-chip")).toHaveLength(2));
    const [anna, support, other] = screen.getAllByTestId("overview-row");
    expect(within(anna).getByTestId("address-pgp-chip").textContent).toBe("PGP");
    expect(within(anna).getByTestId("address-pgp-chip").title).toContain("89AB CDEF 1111 2222");
    expect(within(support).queryByTestId("address-pgp-chip")).not.toBeNull();
    expect(within(other).queryByTestId("address-pgp-chip")).toBeNull();
  });

  it("says which key an address uses and why", async () => {
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId("address-pgp-chip")).toHaveLength(2));
    open("anna@example.com");
    expect(line().textContent).toContain("PGP key: 89AB CDEF 1111 2222 Anna <anna@example.com>");
    expect(line().textContent).toContain("its user ID carries this address");
    open("support@example.com");
    expect(line().textContent).toContain("PGP key: 7654 3210 AAAA BBBB Anna Work <anna@work.example>");
    expect(line().textContent).toContain("assigned to this address");
  });

  it("assigns another key as it is picked, saying which keys lack the address or belong to another one", async () => {
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId("address-pgp-chip")).toHaveLength(2));
    open("anna@example.com");
    expect(screen.queryByTestId("address-pgp-warning")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change the PGP key for anna@example.com" }));
    const select = screen.getByRole("combobox", { name: "PGP key for anna@example.com" }) as HTMLSelectElement;
    expect(select.value).toBe("auto");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Automatic (a key whose user ID carries the address)",
      "89AB CDEF 1111 2222 Anna <anna@example.com>",
      "7654 3210 AAAA BBBB Anna Work <anna@work.example> (not for this address, now for support@example.com)",
    ]);
    fireEvent.change(select, { target: { value: "work" } });
    await waitFor(() => expect(h.put).toHaveBeenCalledWith("/pgp/keys/work/identity", { identity_id: 10 }));
    expect(h.put).toHaveBeenCalledTimes(1);
    // Assigned now, though its user IDs lack the address: said so.
    expect((await screen.findByTestId("address-pgp-warning")).textContent).toContain("do not include anna@example.com");
    expect(line().textContent).toContain("assigned to this address");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("address-pgp-form")).toBeNull();
  });

  it("goes back to automatic: the address's assigned keys are unassigned", async () => {
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId("address-pgp-chip")).toHaveLength(2));
    open("support@example.com");
    // Assigned, but its user IDs lack the address.
    expect(screen.getByTestId("address-pgp-warning")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change the PGP key for support@example.com" }));
    const select = screen.getByRole("combobox", { name: "PGP key for support@example.com" }) as HTMLSelectElement;
    expect(select.value).toBe("work");
    fireEvent.change(select, { target: { value: "auto" } });
    await waitFor(() => expect(h.put).toHaveBeenCalledWith("/pgp/keys/work/identity", { identity_id: null }));
    expect(h.put).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(line().textContent).toContain("No PGP key for this address"));
    expect(screen.queryByTestId("address-pgp-warning")).toBeNull();
  });

  it("without a key for the address: says which key signs instead, and links to Security to create or import one", async () => {
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId("address-pgp-chip")).toHaveLength(2));
    open("other@example.com");
    expect(line().textContent).toContain("No PGP key for this address");
    expect(line().textContent).toContain("your newest key, 89AB CDEF 1111 2222");
    fireEvent.click(screen.getByTestId("address-pgp-create"));
    expect(useUiStore.getState().settingsTab).toBe("security");
  });

  it("with no keys at all: no chips, and the details offer to create or import one", async () => {
    h.keys = [];
    renderOverview();
    open("anna@example.com");
    expect((await screen.findByTestId("address-pgp")).textContent).toContain("No PGP key–Create or import");
    expect(screen.queryByTestId("address-pgp-chip")).toBeNull();
  });

  it("shows nothing where the server has no PGP, and does not ask for keys", async () => {
    h.capabilities = [];
    renderOverview();
    await waitFor(() => expect(h.get).toHaveBeenCalledWith("/health"));
    open("anna@example.com");
    expect(screen.queryByTestId("address-pgp")).toBeNull();
    expect(screen.queryByTestId("address-pgp-chip")).toBeNull();
    expect(h.get).not.toHaveBeenCalledWith("/pgp/keys");
  });

  it("is in Swedish", async () => {
    renderOverview("sv");
    await waitFor(() => expect(screen.getAllByTestId("address-pgp-chip")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Redigera anna@example.com" }));
    expect(line().textContent).toContain("PGP-nyckel: 89AB CDEF 1111 2222");
    expect(line().textContent).toContain("dess användar-id har adressen");
  });
});
