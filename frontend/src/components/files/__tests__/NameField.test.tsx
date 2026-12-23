import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { entry, requests, stubFilesServer } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import { FilesPanel } from "../FilesPanel";
import { joinName, splitName } from "../NameField";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const pdf = (id: number, name: string) => entry({ id, name, file_type: "pdf", mime: "application/pdf" });
const ITEMS = [entry({ id: 1, name: "Archive", kind: "folder" }), pdf(2, "a-invoice.pdf"), pdf(3, "b-receipt.pdf"), pdf(4, "c-letter.pdf")];

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FilesPanel />
    </QueryClientProvider>,
  );
}
const names = () => screen.getAllByTestId("file-name").map((b) => b.textContent);
const field = () => within(screen.getByTestId("file-details")).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
const heading = () => within(screen.getByTestId("file-details")).getByRole("heading", { level: 2 }).textContent;

async function details(name: string) {
  fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
  await waitFor(() => expect(heading()).toBe(name));
}

describe("splitName / joinName", () => {
  it("keeps the extension apart, not for folders, dot files or long tails", () => {
    expect(splitName("invoice 2026.pdf", true)).toEqual({ base: "invoice 2026", ext: ".pdf" });
    expect(splitName("archive.tar.gz", true)).toEqual({ base: "archive.tar", ext: ".gz" });
    expect(splitName("v1.2 notes", true)).toEqual({ base: "v1.2 notes", ext: "" });
    expect(splitName(".env", true)).toEqual({ base: ".env", ext: "" });
    expect(splitName("Projects.old", false)).toEqual({ base: "Projects.old", ext: "" });
    expect(joinName(" Invoice ", ".pdf")).toBe("Invoice.pdf");
    expect(joinName("Invoice.PDF", ".pdf")).toBe("Invoice.PDF");
    expect(joinName("Notes", "")).toBe("Notes");
  });
});

describe("the name field in a file's details", () => {
  beforeEach(() => {
    fakeViewport(1280, 800);
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alex@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: null, filesShowDetails: true, filesPreviewPane: false, shortcutPreset: "gmail" }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("is an input with the base name, the extension after it; Enter saves and the list follows", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await details("a-invoice.pdf");
    expect(field().value).toBe("a-invoice");
    expect(screen.getByTestId("file-name-ext").textContent).toBe(".pdf");
    fireEvent.change(field(), { target: { value: "2026-12 Invoice Example Corp" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await waitFor(() => expect(requests(fetchMock, "PATCH", "/files/2")).toEqual([{ url: "/files/2", body: { name: "2026-12 Invoice Example Corp.pdf" } }]));
    await waitFor(() => expect(names()).toContain("2026-12 Invoice Example Corp.pdf"));
    expect(field().value).toBe("2026-12 Invoice Example Corp");
  });

  it("saves when left, Escape puts the name back, and an empty name is not saved", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await details("b-receipt.pdf");
    fireEvent.change(field(), { target: { value: "draft" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(field().value).toBe("b-receipt");
    // The Escape was the field's: the row stays selected.
    expect(screen.getByRole("checkbox", { name: "Select b-receipt.pdf" })).toHaveProperty("checked", true);
    fireEvent.change(field(), { target: { value: "  " } });
    fireEvent.blur(field());
    expect(field().value).toBe("b-receipt");
    fireEvent.change(field(), { target: { value: "Receipt" } });
    fireEvent.blur(field());
    await waitFor(() => expect(requests(fetchMock, "PATCH", "/files/3")).toEqual([{ url: "/files/3", body: { name: "Receipt.pdf" } }]));
  });

  it("says a refusal under the field", async () => {
    stubFilesServer({ items: ITEMS });
    const stub = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PATCH"
        ? Promise.resolve(new Response(JSON.stringify({ error: { code: "FILES_NAME_TAKEN", message: "That name is taken", status: 409 } }), { status: 409, headers: { "content-type": "application/json" } }))
        : stub(input, init),
    );
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await details("c-letter.pdf");
    fireEvent.change(field(), { target: { value: "a-invoice" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toMatch(/already there/);
    expect(field().getAttribute("aria-invalid")).toBe("true");
  });

  it("F2 focuses it with the base name selected; j and k do not step while it has focus", async () => {
    stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await details("a-invoice.pdf");
    const row = screen.getAllByTestId("file-row").find((r) => r.textContent?.includes("a-invoice.pdf"))!;
    row.focus();
    fireEvent.keyDown(row, { key: "F2" });
    expect(document.activeElement).toBe(field());
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, "a-invoice".length]);
    expect(screen.queryByTestId("files-name-dialog")).toBeNull();
    fireEvent.keyDown(field(), { key: "j" });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(heading()).toBe("a-invoice.pdf");
  });

  it("a folder's details have it too, without an extension", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS });
    renderPanel();
    await waitFor(() => expect(names()).toHaveLength(4));
    await details("Archive");
    expect(field().value).toBe("Archive");
    expect(screen.queryByTestId("file-name-ext")).toBeNull();
    fireEvent.change(field(), { target: { value: "Archive 2026" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await waitFor(() => expect(requests(fetchMock, "PATCH", "/files/1")).toEqual([{ url: "/files/1", body: { name: "Archive 2026" } }]));
  });
});
