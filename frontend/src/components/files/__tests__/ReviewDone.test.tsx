import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { TAGS, entry, requests, stubFilesServer } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import { FilesPanel } from "../FilesPanel";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const [RECEIPTS, WORK] = TAGS;
const pdf = (id: number, name: string, tags = [RECEIPTS]) => entry({ id, name, file_type: "pdf", mime: "application/pdf", tags });
const ITEMS = [pdf(2, "a-scan.pdf"), pdf(3, "b-scan.pdf"), pdf(4, "c-scan.pdf"), pdf(5, "d-done.pdf", [WORK])];

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FilesPanel />
    </QueryClientProvider>,
  );
}

const names = () => screen.getAllByTestId("file-name").map((b) => b.textContent);
const heading = () => within(screen.getByTestId("file-details")).getByRole("heading", { level: 2 }).textContent;

async function openDetails(name: string) {
  fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
  fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
  await waitFor(() => expect(heading()).toBe(name));
}

describe("Done on a file to review", () => {
  beforeEach(() => {
    fakeViewport(1280, 800);
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alex@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: null, filesShowDetails: false }));
    Object.values(toasts).forEach((f) => f.mockClear());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("in a saved view of the tag: takes the tag off, goes on to the next file, and Undo puts it back", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, displayPrefs: { files_review_tag: "t1" } });
    act(() => useUiStore.setState({ filesPlace: "search:tag:Receipts" }));
    renderPanel();
    await waitFor(() => expect(names()).toEqual(["a-scan.pdf", "b-scan.pdf", "c-scan.pdf"]));
    await openDetails("a-scan.pdf");
    const done = await screen.findByRole("button", { name: "Done" });
    expect(done.getAttribute("title")).toBe("Remove the tag Receipts and go to the next file");
    fireEvent.click(done);
    await waitFor(() => expect(heading()).toBe("b-scan.pdf"));
    await waitFor(() => expect(requests(fetchMock, "DELETE", "/files/2/tags/t1")).toHaveLength(1));
    // Done files leave the view; the next one is where the last one was.
    await waitFor(() => expect(names()).toEqual(["b-scan.pdf", "c-scan.pdf"]));
    expect(screen.getByTestId("file-details-position").textContent).toBe("1 / 2");
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("a-scan.pdf is done", expect.anything()));
    const undo = toasts.success.mock.calls[0][1].action;
    expect(undo.label).toBe("Undo");
    act(() => undo.onClick());
    await waitFor(() => expect(requests(fetchMock, "PUT", "/files/2/tags/t1")).toHaveLength(1));
    await waitFor(() => expect(heading()).toBe("a-scan.pdf"));
  });

  it("on the last file the details stay on it, without the tag", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, displayPrefs: { files_review_tag: "t1" } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await openDetails("c-scan.pdf");
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    await waitFor(() => expect(requests(fetchMock, "DELETE", "/files/4/tags/t1")).toHaveLength(1));
    // d-done.pdf comes after it in the folder: the next file, tag or not.
    await waitFor(() => expect(heading()).toBe("d-done.pdf"));
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });

  it("no Done without the tag on the file, or without a review tag set", async () => {
    stubFilesServer({ items: ITEMS, displayPrefs: { files_review_tag: "t1" } });
    const first = renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await openDetails("d-done.pdf");
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    first.unmount();
    vi.unstubAllGlobals();
    act(() => useUiStore.setState({ filesShowDetails: false }));
    stubFilesServer({ items: ITEMS, displayPrefs: { files_review_tag: "" } });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await openDetails("a-scan.pdf");
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });
});
