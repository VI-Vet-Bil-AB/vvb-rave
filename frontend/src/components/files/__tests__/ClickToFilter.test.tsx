import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { TAGS, entry, stubFilesServer } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import { searchTerm, tagTerm } from "../filterQuery";
import { FilesPanel } from "../FilesPanel";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const doc = (correspondent: string, doc_type: string) => ({ date: null, date_auto: false, correspondent_id: 1, correspondent, type_id: 1, doc_type, asn: null });

const ITEMS = [
  entry({ id: 1, name: "Bills", kind: "folder" }),
  entry({ id: 2, name: "power-march.pdf", parent_id: 1, file_type: "pdf", mime: "application/pdf", tags: [TAGS[0]], document: doc("Example Power", "Utility bill") }),
  entry({ id: 3, name: "water-march.pdf", parent_id: 1, file_type: "pdf", mime: "application/pdf", document: doc("Example Water", "Utility bill") }),
  entry({ id: 4, name: "power-april.pdf", file_type: "pdf", mime: "application/pdf", tags: [TAGS[0]], document: doc("Example Power", "Invoice") }),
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

describe("search terms for a clicked value", () => {
  it("quotes values with spaces and passes quotes over", () => {
    expect(searchTerm("correspondent", "Example Power")).toBe('correspondent:"Example Power"');
    expect(searchTerm("doctype", "Invoice")).toBe("doctype:Invoice");
    expect(searchTerm("doctype", "  Invoice ")).toBe("doctype:Invoice");
    // No quotes inside quotes in the search: the longest piece (a correspondent matches on a part).
    expect(searchTerm("correspondent", 'Shop "The Corner" Ltd')).toBe('correspondent:"The Corner"');
    expect(searchTerm("correspondent", 'The "Example Corner Shop"')).toBe('correspondent:"Example Corner Shop"');
  });

  it("names a tag by its name, or by its id when the name has a quote", () => {
    expect(tagTerm({ id: "t1", name: "To review" })).toBe('tag:"To review"');
    expect(tagTerm({ id: "t1", name: "Receipts" })).toBe("tag:Receipts");
    expect(tagTerm({ id: "t9", name: 'The "best"' })).toBe("tag:t9");
  });
});

describe("a click on a tag, correspondent or type searches Files", () => {
  beforeEach(() => {
    fakeViewport(1800, 900);
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alex@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: "1", filesShowDetails: false }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("the correspondent and the type in the list: all of My files, not only the folder", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toEqual(["power-march.pdf", "water-march.pdf"]));
    const row = screen.getAllByTestId("file-row")[0];
    fireEvent.click(within(row).getByRole("button", { name: "Example Power" }));
    expect(useUiStore.getState().filesPlace).toBe('search:correspondent:"Example Power"');
    await waitFor(() => expect(names()).toEqual(["power-march.pdf", "power-april.pdf"]));
    fireEvent.click(within(screen.getAllByTestId("file-row")[1]).getByRole("button", { name: "Invoice" }));
    expect(useUiStore.getState().filesPlace).toBe("search:doctype:Invoice");
    await waitFor(() => expect(names()).toEqual(["power-april.pdf"]));
  });

  it("a tag of a row does not select the row", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(2));
    fireEvent.click(within(screen.getAllByTestId("file-row")[0]).getByRole("button", { name: "Receipts" }));
    expect(useUiStore.getState().filesPlace).toBe("search:tag:Receipts");
    await waitFor(() => expect(names()).toEqual(["power-march.pdf", "power-april.pdf"]));
    expect(screen.getByRole("checkbox", { name: "Select power-march.pdf" })).toHaveProperty("checked", false);
  });

  it("a tag in the details", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(2));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select power-march.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
    const details = await screen.findByTestId("file-details");
    fireEvent.click(within(details).getByRole("button", { name: "Receipts" }));
    expect(useUiStore.getState().filesPlace).toBe("search:tag:Receipts");
  });
});
