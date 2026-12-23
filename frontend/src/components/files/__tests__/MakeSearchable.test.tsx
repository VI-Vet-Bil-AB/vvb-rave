import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { resetUploads } from "@/stores/useUploadStore";
import { entry, requests, stubFilesServer } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import type { SearchableJob } from "@/types/files";
import { FilesPanel } from "../FilesPanel";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const ITEMS = [
  entry({ id: 4, name: "Archive", kind: "folder" }),
  entry({ id: 3, name: "budget.xlsx", file_type: "sheets", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
  entry({ id: 10, name: "receipt.jpg", file_type: "images", mime: "image/jpeg" }),
  entry({ id: 11, name: "offer.pdf", file_type: "pdf", mime: "application/pdf" }),
];

function job(p: Partial<SearchableJob>): SearchableJob {
  return {
    id: "j1",
    state: "done",
    scope: { kind: "all" },
    title: "",
    total: 6,
    done: 6,
    counts: { made: 3, already_text: 2, not_readable: 0, quota_full: 0, too_large: 1, failed: 0 },
    current: null,
    error: null,
    cancel_requested: false,
    created_at: "2026-12-22T10:00:00Z",
    finished_at: "2026-12-22T10:05:00Z",
    ...p,
  };
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FilesPanel />
    </QueryClientProvider>,
  );
}

const names = () => screen.getAllByTestId("file-name").map((b) => b.textContent);
const row = (name: string) => screen.getAllByTestId("file-row").find((r) => within(r).getByTestId("file-name").textContent === name)!;

async function menuOf(name: string) {
  fireEvent.contextMenu(row(name), { clientX: 200, clientY: 120 });
  return screen.findByRole("menu", { name: `Actions for ${name}` });
}

const itemsOf = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((i) => i.textContent);

describe("Make searchable in Files", () => {
  beforeEach(() => {
    fakeViewport(1280, 800);
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alice@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: null, filesShowDetails: false }));
    resetUploads();
    Object.values(toasts).forEach((f) => f.mockClear());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("is offered on the scans the server names, and starts a job for one", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [10] } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/check")).not.toHaveLength(0));
    expect(requests(fetchMock, "POST", "/files/searchable/check")[0].body.ids).toEqual([3, 10, 11]);

    let menu = await menuOf("receipt.jpg");
    await waitFor(() => expect(itemsOf(menu)).toContain("Make searchable"));
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Make searchable" }));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/jobs").map((r) => r.body)).toEqual([{ kind: "files", ids: [10] }]));
    expect(toasts.success).toHaveBeenCalledWith("Making scans searchable in the background");
    // The job's progress, above the list.
    const banner = await screen.findByTestId("searchable-job");
    expect(within(banner).getByText("Making scans searchable: 0 of 1")).toBeTruthy();
    expect(within(banner).getByRole("progressbar")).toBeTruthy();
    fireEvent.click(within(banner).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(requests(fetchMock, "POST", /\/stop$/)).toHaveLength(1));
    await waitFor(() => expect(within(screen.getByTestId("searchable-job")).getByText("Stopping…")).toBeTruthy());

    // Not on a spreadsheet, nor on a PDF with text.
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu = await menuOf("budget.xlsx");
    expect(itemsOf(menu)).not.toContain("Make searchable");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu = await menuOf("offer.pdf");
    expect(itemsOf(menu)).not.toContain("Make searchable");
  });

  it("asks for a folder whether to take its subfolders too", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [] } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    const menu = await menuOf("Archive");
    await waitFor(() => expect(itemsOf(menu)).toContain("Make scans in this folder searchable…"));
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Make scans in this folder searchable…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Make the scans in Archive searchable" });
    const sub = within(dialog).getByRole("checkbox", { name: "Include subfolders" }) as HTMLInputElement;
    expect(sub.checked).toBe(true);
    fireEvent.click(sub);
    fireEvent.click(within(dialog).getByRole("button", { name: "Make searchable" }));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/jobs").map((r) => r.body)).toEqual([{ kind: "folder", id: 4, subfolders: false }]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("is offered on a selection with a scan in it", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [10] } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/check")).not.toHaveLength(0));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select budget.xlsx" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select receipt.jpg" }));
    fireEvent.contextMenu(row("receipt.jpg"), { clientX: 200, clientY: 80 });
    const menu = await screen.findByRole("menu", { name: "Actions for the selected items" });
    expect(itemsOf(menu)).toEqual(["Download", "Move to…", "Make searchable", "Tag", "Move to trash"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Make searchable" }));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/jobs").map((r) => r.body)).toEqual([{ kind: "files", ids: [3, 10] }]));
  });

  it("offers only Make searchable in the menus, never Read the text again", async () => {
    // receipt.jpg not made searchable yet; offer.pdf made searchable before (no candidate): both can be read again, but only in the details.
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [10], rereadable: [10, 11] } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/check")).not.toHaveLength(0));
    let menu = await menuOf("receipt.jpg");
    await waitFor(() => expect(itemsOf(menu)).toContain("Make searchable"));
    expect(itemsOf(menu)).not.toContain("Read the text again");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu = await menuOf("offer.pdf");
    expect(itemsOf(menu)).not.toContain("Make searchable");
    expect(itemsOf(menu)).not.toContain("Read the text again");
  });

  it("offers no Read the text again on a selection", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [10], rereadable: [10, 11] } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/check")).not.toHaveLength(0));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select offer.pdf" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select receipt.jpg" }));
    fireEvent.contextMenu(row("receipt.jpg"), { clientX: 200, clientY: 80 });
    const menu = await screen.findByRole("menu", { name: "Actions for the selected items" });
    expect(itemsOf(menu)).toEqual(["Download", "Move to…", "Make searchable", "Tag", "Move to trash"]);
  });

  it("offers both in a scan's details, Read again in its Text section", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [10], rereadable: [10] } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select receipt.jpg" }));
    fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
    const details = await screen.findByTestId("file-details");
    const text = within(details).getByTestId("file-text");
    fireEvent.click(await within(text).findByRole("button", { name: "Read again" }));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/read-again").map((r) => r.body)).toEqual([{ ids: [10] }]));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Reading the text again in the background"));
    fireEvent.click(within(details).getByTestId("file-make-searchable"));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/jobs").map((r) => r.body)).toEqual([{ kind: "files", ids: [10] }]));
  });

  it("offers no Read again on a file that is not a scan", async () => {
    stubFilesServer({ items: ITEMS, searchable: { candidates: [10], rereadable: [10] } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select budget.xlsx" }));
    fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
    const details = await screen.findByTestId("file-details");
    await within(details).findByTestId("file-text");
    expect(within(details).queryByTestId("file-read-again")).toBeNull();
    expect(within(details).queryByTestId("file-make-searchable")).toBeNull();
  });

  it("is not offered without the server's OCR", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [10], ocr: false } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await waitFor(() => expect(requests(fetchMock, "GET", "/files/searchable/jobs")).not.toHaveLength(0));
    let menu = await menuOf("receipt.jpg");
    expect(itemsOf(menu)).not.toContain("Make searchable");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu = await menuOf("Archive");
    expect(itemsOf(menu)).not.toContain("Make scans in this folder searchable…");
    expect(requests(fetchMock, "POST", "/files/searchable/check")).toEqual([]);
  });

  it("sums up a job that ended, until dismissed", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, searchable: { candidates: [], jobs: [job({ title: "Receipts" })] } });
    renderPanel();
    const banner = await screen.findByTestId("searchable-job");
    expect(banner.textContent).toContain("Scans made searchable");
    expect(banner.textContent).toContain("in Receipts");
    expect(within(banner).getByTestId("searchable-job-counts").textContent).toBe("3 made searchable · 2 already had text · 1 too large");
    expect(within(banner).queryByRole("progressbar")).toBeNull();
    fireEvent.click(within(banner).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(requests(fetchMock, "DELETE", "/files/searchable/jobs/j1")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId("searchable-job")).toBeNull());
  });

  it("says when a folder job found nothing to make searchable", async () => {
    stubFilesServer({
      items: ITEMS,
      searchable: { candidates: [], jobs: [job({ title: "Receipts", total: 0, done: 0, counts: { made: 0, already_text: 0, not_readable: 0, quota_full: 0, too_large: 0, failed: 0 } })] },
    });
    renderPanel();
    const banner = await screen.findByTestId("searchable-job");
    expect(within(banner).getByTestId("searchable-job-headline").textContent).toBe("Nothing to make searchable · in Receipts");
    expect(within(banner).getByTestId("searchable-job-counts").textContent).toBe(
      "No scans without text were found (PDFs that already have text are left as they are).",
    );
  });

  it("leads with what happened when nothing was made searchable", async () => {
    stubFilesServer({
      items: ITEMS,
      searchable: { candidates: [], jobs: [job({ total: 5, done: 5, counts: { made: 0, already_text: 5, not_readable: 0, quota_full: 0, too_large: 0, failed: 0 } })] },
    });
    renderPanel();
    const banner = await screen.findByTestId("searchable-job");
    expect(within(banner).getByTestId("searchable-job-headline").textContent).toBe("No scans made searchable");
    expect(within(banner).getByTestId("searchable-job-counts").textContent).toBe("5 already had text");
  });

  it("offers to try the failed files of a done job again", async () => {
    const { fetchMock } = stubFilesServer({
      items: ITEMS,
      searchable: { candidates: [], jobs: [job({ counts: { made: 3, already_text: 2, not_readable: 0, quota_full: 0, too_large: 0, failed: 1 } })] },
    });
    renderPanel();
    const banner = await screen.findByTestId("searchable-job");
    expect(within(banner).queryByRole("button", { name: "Resume" })).toBeNull();
    fireEvent.click(within(banner).getByRole("button", { name: "Try the failed ones again" }));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/jobs/j1/resume")).toHaveLength(1));
    await waitFor(() => expect(within(screen.getByTestId("searchable-job")).getByText("Making scans searchable: 5 of 6")).toBeTruthy());
  });

  it("announces the headline only, not the buttons", async () => {
    stubFilesServer({ items: ITEMS, searchable: { candidates: [], jobs: [job({ state: "running", done: 2, finished_at: null })] } });
    renderPanel();
    const banner = await screen.findByTestId("searchable-job");
    const live = within(banner).getByRole("status");
    expect(live.textContent).toContain("Making scans searchable: 2 of 6");
    expect(within(live).queryByRole("button")).toBeNull();
    expect(banner.getAttribute("role")).toBeNull();
  });

  it("offers no retry on a done job with nothing failed", async () => {
    stubFilesServer({ items: ITEMS, searchable: { candidates: [], jobs: [job({})] } });
    renderPanel();
    const banner = await screen.findByTestId("searchable-job");
    expect(within(banner).queryByRole("button", { name: "Try the failed ones again" })).toBeNull();
  });

  it("offers Resume on a stopped job", async () => {
    stubFilesServer({ items: ITEMS, searchable: { candidates: [], jobs: [job({ state: "cancelled", done: 2, finished_at: null })] } });
    renderPanel();
    const banner = await screen.findByTestId("searchable-job");
    expect(banner.textContent).toContain("Stopped at 2 of 6");
    expect(within(banner).getByRole("button", { name: "Resume" })).toBeTruthy();
  });
});
