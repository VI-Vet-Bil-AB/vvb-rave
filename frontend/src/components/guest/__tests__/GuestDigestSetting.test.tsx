import { fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { GuestDigestSetting } from "../GuestDigestSetting";
import { GuestFiles } from "../GuestFiles";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api", () => ({
  apiGet: api.get,
  apiPost: vi.fn(),
  apiPut: api.put,
  apiPatch: vi.fn(),
  apiDelete: vi.fn(),
  apiLinkUrl: (p: string) => `/api${p}`,
}));

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithIntl(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("The daily mail switch of a person outside Rave", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows their setting and turns it off and on", async () => {
    api.get.mockResolvedValue({ on: true });
    api.put.mockImplementation((_p: string, body: { on: boolean }) => Promise.resolve({ on: body.on }));
    wrap(<GuestDigestSetting />);
    const toggle = await screen.findByRole("switch", { name: "Daily mail about new files" });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    expect(api.get).toHaveBeenCalledWith("/external/digest", expect.anything());

    fireEvent.click(toggle);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/external/digest", { on: false }));
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));

    fireEvent.click(toggle);
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith("/external/digest", { on: true }));
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  });

  it("shows it off when they turned it off, and says when a change fails", async () => {
    api.get.mockResolvedValue({ on: false });
    api.put.mockRejectedValue(new Error("offline"));
    wrap(<GuestDigestSetting />);
    const toggle = await screen.findByRole("switch", { name: "Daily mail about new files" });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    fireEvent.click(toggle);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not change the setting");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
});

describe("The daily mail's link", () => {
  it("opens the share on what is new and leaves the address clean", async () => {
    const folder = { id: 5, name: "Receipts", kind: "folder", file_type: "folder", size: 0, mime: "", modified_at: 1_700_000_000 };
    const fresh = { id: 7, name: "february.pdf", kind: "file", file_type: "pdf", size: 1300, mime: "application/pdf", modified_at: 1_700_500_000 };
    api.get.mockImplementation((path: string) => {
      if (path === "/external/me") return Promise.resolve({ email: "books@example.net", name: "Bea Books", shared_by: [], last_login_at: 2, previous_login_at: 1 });
      if (path === "/files/shared-with-me") return Promise.resolve({ items: [{ id: "s1", owner: "alice@example.com", created_at: 1, item: folder }] });
      if (path === "/files/shared-with-me/s1/new") return Promise.resolve({ since: 1, items: [fresh] });
      if (path.startsWith("/files/shared-with-me/s1")) return Promise.resolve({ owner: "alice@example.com", item: folder, path: [], items: [], total: 0, allowed_tags: [], tags: {}, new: [], seen: [], since: 1 });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    window.history.replaceState(null, "", "/guest#new=s1");
    wrap(<GuestFiles onSignedOut={() => {}} onRenewed={() => {}} />);
    expect(await screen.findByText("february.pdf")).toBeTruthy();
    expect(screen.getByTestId("guest-only-new").getAttribute("aria-pressed")).toBe("true");
    expect(window.location.hash).toBe("");
    // The place is in the address as any other (a reload keeps the share).
    expect(window.location.search).toBe("?share=s1");
  });
});
