import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { entry, requests, stubFilesServer } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import { FilesPanel } from "../FilesPanel";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const pdf = (id: number, name: string) => entry({ id, name, file_type: "pdf", mime: "application/pdf" });
const ITEMS = [pdf(2, "a-invoice.pdf"), pdf(3, "b-receipt.pdf"), entry({ id: 4, name: "c-notes.txt", file_type: "text", mime: "text/plain" }), pdf(5, "d-letter.pdf")];

describe("the full preview's strip in Files", () => {
  beforeEach(() => {
    fakeViewport(1280, 800);
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alex@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: null, filesShowDetails: false, filesPreviewPane: false }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("shows the grid's thumbnails (a PDF's first page), the icon where there is none, and fetches no other file", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, noThumbs: ["/files/5/thumb"] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FilesPanel />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByTestId("file-name")).toHaveLength(4));
    fireEvent.click(screen.getAllByTestId("file-name")[0]);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getAllByTestId("preview-strip-thumb").map((i) => i.getAttribute("data-src"))).toEqual([
        "/api/files/2/thumb?v=e2&account_id=a1",
        "/api/files/3/thumb?v=e3&account_id=a1",
      ]),
    );
    expect(within(dialog).getAllByTestId("preview-strip-thumb")[0].getAttribute("src")).toMatch(/^blob:/);
    // The PDF without a thumbnail (415) and the text file keep their icons
    // (the list's row asks for that thumbnail too).
    await waitFor(() => expect(requests(fetchMock, "GET", "/files/5/thumb").length).toBeGreaterThanOrEqual(1));
    expect(requests(fetchMock, "GET", "/files/4/thumb")).toHaveLength(0);
    // The strip does not load the files themselves.
    for (const id of [3, 4, 5]) expect(requests(fetchMock, "GET", `/files/${id}/content`)).toHaveLength(0);
    // A tile whose image cannot be shown falls back to the icon.
    fireEvent.error(within(dialog).getAllByTestId("preview-strip-thumb")[1]);
    expect(within(dialog).getAllByTestId("preview-strip-thumb")).toHaveLength(1);
  });
});
