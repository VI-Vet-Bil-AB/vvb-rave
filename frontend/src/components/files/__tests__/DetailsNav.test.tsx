import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { entry, stubFilesServer } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import { FilesPanel } from "../FilesPanel";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const ITEMS = [
  entry({ id: 1, name: "Archive", kind: "folder" }),
  entry({ id: 2, name: "a-invoice.pdf", file_type: "pdf", mime: "application/pdf" }),
  entry({ id: 3, name: "b-receipt.pdf", file_type: "pdf", mime: "application/pdf" }),
  entry({ id: 4, name: "c-letter.pdf", file_type: "pdf", mime: "application/pdf" }),
];

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FilesPanel />
    </QueryClientProvider>,
  );
}

const names = () => screen.getAllByTestId("file-name").map((b) => b.textContent);
const heading = () => within(screen.getByTestId("file-details")).getByRole("heading", { level: 2, hidden: true }).textContent;
const position = () => screen.getByTestId("file-details-position").textContent;

async function openDetails(name: string) {
  fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
  fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
  await waitFor(() => expect(heading()).toBe(name));
}

describe("previous and next in a file's details", () => {
  beforeEach(() => {
    fakeViewport(1280, 800);
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alex@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: null, filesShowDetails: false, shortcutPreset: "gmail", filesSort: "name", filesOrder: "asc" }));
    Object.values(toasts).forEach((f) => f.mockClear());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("steps through the folder's files in the list's order, folders passed over, the row selected", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toEqual(["Archive", "a-invoice.pdf", "b-receipt.pdf", "c-letter.pdf"]));
    await openDetails("a-invoice.pdf");
    expect(position()).toBe("1 / 3");
    expect(screen.getByRole("button", { name: "Previous file" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Next file" }));
    await waitFor(() => expect(heading()).toBe("b-receipt.pdf"));
    expect(position()).toBe("2 / 3");
    expect(screen.getByRole("checkbox", { name: "Select b-receipt.pdf" })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "Select a-invoice.pdf" })).toHaveProperty("checked", false);
    fireEvent.click(screen.getByRole("button", { name: "Next file" }));
    await waitFor(() => expect(heading()).toBe("c-letter.pdf"));
    expect(screen.getByRole("button", { name: "Next file" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Previous file" }));
    await waitFor(() => expect(heading()).toBe("b-receipt.pdf"));
  });

  it("follows the sort order: newest first", async () => {
    stubFilesServer({ items: ITEMS.map((i) => ({ ...i, size: i.id * 100 })) });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    fireEvent.click(screen.getByRole("button", { name: "Size" }));
    fireEvent.click(screen.getByRole("button", { name: "Size" }));
    await waitFor(() => expect(names()).toEqual(["Archive", "c-letter.pdf", "b-receipt.pdf", "a-invoice.pdf"]));
    await openDetails("c-letter.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Next file" }));
    await waitFor(() => expect(heading()).toBe("b-receipt.pdf"));
  });

  it("j and k step, not while typing, and not with shortcuts off", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await openDetails("a-invoice.pdf");
    fireEvent.keyDown(document.body, { key: "j" });
    await waitFor(() => expect(heading()).toBe("b-receipt.pdf"));
    fireEvent.keyDown(document.body, { key: "k" });
    await waitFor(() => expect(heading()).toBe("a-invoice.pdf"));
    // In the search field j is a letter.
    const search = screen.getByRole("searchbox", { name: "Search files" });
    fireEvent.keyDown(search, { key: "j" });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(heading()).toBe("a-invoice.pdf");
    act(() => useUiStore.setState({ shortcutPreset: "off" }));
    fireEvent.keyDown(document.body, { key: "j" });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(heading()).toBe("a-invoice.pdf");
  });

  it("↑ and ↓ in the list move the selection and the details follow; Ctrl moves only the focus, Shift extends", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await openDetails("a-invoice.pdf");
    const row = (name: string) => screen.getAllByTestId("file-row").find((r) => r.textContent?.includes(name))!;
    const checked = () => screen.getAllByRole("checkbox", { name: /^Select / }).filter((c) => (c as HTMLInputElement).checked).map((c) => c.getAttribute("aria-label"));
    fireEvent.keyDown(row("a-invoice.pdf"), { key: "ArrowDown" });
    await waitFor(() => expect(heading()).toBe("b-receipt.pdf"));
    expect(checked()).toEqual(["Select b-receipt.pdf"]);
    fireEvent.keyDown(row("b-receipt.pdf"), { key: "ArrowDown", ctrlKey: true });
    expect(document.activeElement).toBe(row("c-letter.pdf"));
    expect(checked()).toEqual(["Select b-receipt.pdf"]);
    fireEvent.keyDown(row("c-letter.pdf"), { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(row("b-receipt.pdf"), { key: "ArrowDown", shiftKey: true });
    expect(checked()).toEqual(["Select b-receipt.pdf", "Select c-letter.pdf"]);
  });

  it("steps through search results in their order", async () => {
    stubFilesServer({ items: ITEMS });
    act(() => useUiStore.setState({ filesPlace: "search:pdf" }));
    renderPanel();
    await waitFor(() => expect(names()).toEqual(["a-invoice.pdf", "b-receipt.pdf", "c-letter.pdf"]));
    await openDetails("c-letter.pdf");
    expect(position()).toBe("3 / 3");
    fireEvent.click(screen.getByRole("button", { name: "Previous file" }));
    await waitFor(() => expect(heading()).toBe("b-receipt.pdf"));
  });

  it("loads the next page at the end of what is loaded and goes on there", async () => {
    const many = Array.from({ length: 205 }, (_, i) => entry({ id: 100 + i, name: `scan ${String(i).padStart(3, "0")}.pdf`, file_type: "pdf", mime: "application/pdf" }));
    stubFilesServer({ items: many });
    act(() => useUiStore.setState({ filesPlace: "search:scan" }));
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(200));
    await openDetails("scan 199.pdf");
    expect(position()).toBe("200 / 205");
    fireEvent.click(screen.getByRole("button", { name: "Next file" }));
    await waitFor(() => expect(heading()).toBe("scan 200.pdf"));
    expect(position()).toBe("201 / 205");
  }, 30000);

  it("the details follow the file the preview steps to", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
    fireEvent.click(screen.getAllByTestId("file-name")[1]);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Select a-invoice.pdf", hidden: true })).toHaveProperty("checked", true));
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Select b-receipt.pdf", hidden: true })).toHaveProperty("checked", true));
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(heading()).toBe("b-receipt.pdf");
  });

  it("works in the details sheet on a phone", async () => {
    fakeViewport(390, 844);
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    fireEvent.click(screen.getByRole("button", { name: "Actions for b-receipt.pdf" }));
    const sheet = await screen.findByRole("dialog", { name: "Actions for b-receipt.pdf" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Details and tags" }));
    const details = await screen.findByTestId("file-details-sheet");
    await waitFor(() => expect(within(details).getByRole("heading", { name: "b-receipt.pdf" })).toBeTruthy());
    expect(position()).toBe("2 / 3");
    fireEvent.click(within(details).getByRole("button", { name: "Next file" }));
    await waitFor(() => expect(within(screen.getByTestId("file-details-sheet")).getByRole("heading", { name: "c-letter.pdf" })).toBeTruthy());
  });
});
