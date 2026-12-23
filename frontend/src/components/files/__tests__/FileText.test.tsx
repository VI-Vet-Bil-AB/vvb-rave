import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyText } from "@/lib/clipboard";
import { requests, stubFilesServer } from "@/test/filesServer";
import { FileTextSection } from "../FileTextSection";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));
vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn(async () => true) }));

function renderSection(fileId: number, rereadable = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FileTextSection fileId={fileId} rereadable={rereadable} />
    </QueryClientProvider>,
  );
}

const open = () => fireEvent.click(screen.getByRole("button", { name: "Text" }));

describe("A file's Text section", () => {
  beforeEach(() => {
    Object.values(toasts).forEach((f) => f.mockClear());
    vi.mocked(copyText).mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is closed at first and fetches the text only when opened", async () => {
    const { fetchMock } = stubFilesServer({ texts: { 7: "Invoice 1042\nTotal 12.50" } });
    renderSection(7);
    const toggle = screen.getByRole("button", { name: "Text" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(requests(fetchMock, "GET", "/files/7/text")).toEqual([]);
    open();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const body = await screen.findByTestId("file-text-body");
    expect(body.textContent).toBe("Invoice 1042\nTotal 12.50");
    expect(requests(fetchMock, "GET", "/files/7/text")).toHaveLength(1);
    expect(screen.getByText(/^Read from the version of /)).toBeTruthy();
    expect(screen.queryByTestId("file-text-cut")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("Invoice 1042\nTotal 12.50"));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Text copied"));

    open();
    expect(screen.queryByTestId("file-text-body")).toBeNull();
  });

  it("says when the text is not read yet, and when none was found", async () => {
    stubFilesServer({ fileTexts: { 7: { state: "pending" } } });
    const { unmount } = renderSection(7);
    open();
    expect((await screen.findByTestId("file-text-pending")).textContent).toBe("Not read yet. The text shows here once the search has read the file.");
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
    unmount();

    stubFilesServer({});
    renderSection(8);
    open();
    expect((await screen.findByTestId("file-text-none")).textContent).toBe("No text was found in this file.");
  });

  it("says when only the start of a long text is sent, and while it is read again", async () => {
    stubFilesServer({ texts: { 7: "a".repeat(2048) }, fileTexts: { 7: { truncated: true, total_bytes: 5 * 1024 * 1024, reading_again: true } } });
    renderSection(7);
    open();
    const cut = await screen.findByTestId("file-text-cut");
    expect(cut.textContent).toMatch(/^Only the first .+ of .+ is shown \(and copied\)\.$/);
    expect(screen.getByRole("status").textContent).toBe("Being read again; until then this is the text read before.");
  });

  it("reads the text again from its header, open or not", async () => {
    const { fetchMock } = stubFilesServer({ texts: { 7: "Total 12.50" } });
    renderSection(7, true);
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    await waitFor(() => expect(requests(fetchMock, "POST", "/files/searchable/read-again").map((r) => r.body)).toEqual([{ ids: [7] }]));
    expect(requests(fetchMock, "GET", "/files/7/text")).toEqual([]);
  });

  it("has no Read again on a file the OCR does not read", () => {
    stubFilesServer({});
    renderSection(7, false);
    expect(within(screen.getByTestId("file-text")).queryByRole("button", { name: "Read again" })).toBeNull();
  });
});
