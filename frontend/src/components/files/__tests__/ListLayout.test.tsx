import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { TAGS, entry, requests, stubFilesServer } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import { FilesPanel } from "../FilesPanel";
import { CHIP_MAX, DOTS_BELOW, chipWidth, fitTags } from "../RowTags";
import { docDateText } from "../FileTable";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const doc = (date: string | null) => ({ date, correspondent: null, doc_type: null }) as never;
const ITEMS = [
  entry({ id: 2, name: "a.pdf", size: 300, modified_at: 1764600000, file_type: "pdf", mime: "application/pdf", document: doc("2025-11-13") }),
  entry({ id: 3, name: "b.pdf", size: 100, modified_at: 1764500000, file_type: "pdf", mime: "application/pdf", document: doc(null) }),
  entry({ id: 4, name: "c.pdf", size: 200, modified_at: 1764400000, file_type: "pdf", mime: "application/pdf", tags: [...TAGS], document: doc("2025-12-01") }),
];

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FilesPanel />
    </QueryClientProvider>,
  );
}
const names = () => screen.getAllByTestId("file-name").map((b) => b.textContent);
const saved = () => JSON.parse(localStorage.getItem("rav-ui-settings") ?? "{}");

describe("fitting a row's tags", () => {
  it("shows the chips that fit with +N, and dots when there is little room", () => {
    const tags = ["Receipts", "Outside the EU: services", "Purchases"];
    expect(fitTags(tags, null)).toEqual({ mode: "chips", shown: 3 });
    expect(fitTags(tags, 1000)).toEqual({ mode: "chips", shown: 3 });
    expect(chipWidth("Outside the EU: services")).toBe(CHIP_MAX);
    // Receipts (78) and "+N" fit, the long one not.
    expect(fitTags(tags, 120)).toEqual({ mode: "chips", shown: 1 });
    // Not even the first beside "+N": dots, not a chip cut to its icon.
    expect(fitTags(tags, 80).mode).toBe("dots");
    expect(fitTags(["Receipts"], 80)).toEqual({ mode: "chips", shown: 1 });
    expect(fitTags(tags, DOTS_BELOW - 1).mode).toBe("dots");
    expect(fitTags(tags, 24)).toEqual({ mode: "dots", shown: 1 });
  });
});

describe("the Files list's dates and order", () => {
  beforeEach(() => {
    fakeViewport(1280, 800);
    localStorage.removeItem("rav-ui-settings");
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alex@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: null, filesShowDetails: false, filesView: "list", filesSort: "name", filesOrder: "asc" }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("a document date reads as a day, without a midnight time", () => {
    const now = new Date(2025, 11, 20);
    expect(docDateText("2025-12-01", now)).not.toMatch(/\d:\d\d/);
    expect(docDateText("2024-03-05", now)).toMatch(/2024/);
  });

  it("sorted by the document date, the date column shows that date under Date, the order matching it", async () => {
    stubFilesServer({ items: ITEMS });
    act(() => useUiStore.setState({ filesSort: "date", filesOrder: "desc" }));
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(3));
    const head = screen.getByRole("columnheader", { name: /^Date/ });
    expect(head.getAttribute("aria-sort")).toBe("descending");
    expect(screen.queryByRole("columnheader", { name: /^Modified/ })).toBeNull();
    const dates = screen.getAllByTestId("file-date").map((d) => d.textContent);
    expect(dates[names().indexOf("c.pdf")]).toBe(docDateText("2025-12-01"));
    // Without a document date the sort uses when it last changed: shown so, marked.
    expect(within(screen.getAllByTestId("file-date")[names().indexOf("b.pdf")]).getByTitle("Modified")).toBeTruthy();
  });

  it("the Sort menu sets the order for the list and the grid, kept on this device, and the headers stay in step", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toEqual(["a.pdf", "b.pdf", "c.pdf"]));
    const trigger = screen.getByRole("button", { name: "Sort: Name" });
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Size" }));
    await waitFor(() => expect(names()).toEqual(["b.pdf", "c.pdf", "a.pdf"]));
    expect(saved()).toMatchObject({ filesSort: "size", filesOrder: "asc" });
    expect(screen.getByRole("columnheader", { name: /^Size/ }).getAttribute("aria-sort")).toBe("ascending");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Sort: Size" }), { button: 0, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Descending" }));
    await waitFor(() => expect(names()).toEqual(["a.pdf", "c.pdf", "b.pdf"]));
    expect(requests(fetchMock, "GET", "/files").some((r) => r.url.includes("sort=size") && r.url.includes("order=desc"))).toBe(true);
    // The grid has the same order.
    fireEvent.click(screen.getByTestId("files-view-grid"));
    await waitFor(() => expect(screen.getAllByTestId("file-tile-name").map((n) => n.textContent)).toEqual(["a.pdf", "c.pdf", "b.pdf"]));
    expect(screen.getByRole("button", { name: "Sort: Size" })).toBeTruthy();
  });

  it("a row's tags are chips with their whole name as the title", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(3));
    const row = screen.getAllByTestId("file-row").find((r) => r.textContent?.includes("c.pdf"))!;
    const chips = within(row).getAllByTestId("row-tag");
    expect(chips.map((c) => c.textContent)).toEqual(TAGS.map((x) => x.name));
    expect(within(chips[0]).getByRole("button").getAttribute("title")).toBe(`Show all files tagged ${TAGS[0].name}`);
  });
});
