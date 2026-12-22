import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { entry, requests, stubFilesServer, TAGS } from "@/test/filesServer";
import type { ScanFolder } from "@/types/files";
import { FILES_SETTINGS_TIMEOUT_MS } from "@/hooks/useFiles";
import { FilesSettings } from "../FilesSettings";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const ITEMS = [
  entry({ id: 1, name: "Documents", kind: "folder" }),
  entry({ id: 2, name: "Private", kind: "folder", parent_id: 1 }),
  entry({ id: 3, name: "Company", kind: "folder" }),
];
const PRIVATE: ScanFolder = { id: "sfA", name: "Private", folder_id: 2, folder_path: "Documents/Private", tag: TAGS[0], broken: false };
const GONE: ScanFolder = { id: "sfB", name: "Old job", folder_id: 99, folder_path: null, tag: null, broken: true };

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FilesSettings />
    </QueryClientProvider>,
  );
}

const rows = () => screen.getAllByTestId("scan-folder-row").map((r) => r.textContent);

describe("Settings → Files → Scan folders", () => {
  beforeEach(() => {
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alice@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    Object.values(toasts).forEach((f) => f.mockClear());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lists them with folder and tag, and a folder deleted since as broken", async () => {
    stubFilesServer({ items: ITEMS, scanFolders: [PRIVATE, GONE] });
    const { container } = renderSettings();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain("Documents/Private");
    expect(rows()[0]).toContain("Receipts");
    expect(rows()[1]).toContain("Folder deleted: choose another");
    // Where the settings search scrolls to.
    expect(container.querySelector("#setting-scan-folders")).toBeTruthy();
  });

  it("adds one with a folder and a new tag, and saves the whole list", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, scanFolders: [PRIVATE] });
    renderSettings();
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Add scan folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Add scan folder" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Company" } });

    fireEvent.click(within(dialog).getByTestId("scan-folder-folder"));
    const picker = await screen.findByTestId("scan-folder-picker");
    fireEvent.click(await within(picker).findByRole("button", { name: "Company" }));
    await waitFor(() => expect(within(picker).getByRole("navigation", { name: "Path" }).textContent).toContain("Company"));
    fireEvent.click(within(picker).getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect(within(dialog).getByTestId("scan-folder-folder").textContent).toContain("Company"));

    const tag = (await within(dialog).findByLabelText("Tag")) as HTMLSelectElement;
    await waitFor(() => expect(within(tag).getByRole("option", { name: "Work" })).toBeTruthy());
    fireEvent.change(tag, { target: { value: "__new__" } });
    fireEvent.change(within(dialog).getByLabelText("Tag"), { target: { value: "Invoices" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect((within(dialog).getByLabelText("Tag") as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("Invoices"));

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add scan folder" })).toBeNull());
    const put = requests(fetchMock, "PUT", "/files/settings");
    expect(put).toHaveLength(1);
    const newTag = requests(fetchMock, "POST", "/tags")[0];
    expect(newTag.body).toMatchObject({ name: "Invoices" });
    expect(put[0].body.scan_folders).toEqual([
      { id: "sfA", name: "Private", folder_id: 2, tag_id: "t1" },
      { name: "Company", folder_id: 3, tag_id: expect.stringMatching(/^t\d+$/) },
    ]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[1]).toContain("Invoices");
  });

  it("reorders, edits and removes", async () => {
    const company: ScanFolder = { id: "sfC", name: "Company", folder_id: 3, folder_path: "Company", tag: null, broken: false };
    const { fetchMock } = stubFilesServer({ items: ITEMS, scanFolders: [PRIVATE, company] });
    renderSettings();
    await waitFor(() => expect(rows()).toHaveLength(2));
    const lists = () => requests(fetchMock, "PUT", "/files/settings").map((r) => (r.body.scan_folders as { id: string; name: string }[]).map((f) => f.name));

    fireEvent.click(screen.getByRole("button", { name: "Move Company up" }));
    await waitFor(() => expect(rows()[0]).toContain("Company"));
    expect(lists()).toEqual([["Company", "Private"]]);

    fireEvent.click(screen.getByRole("button", { name: "Edit Private" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit scan folder" });
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("Private");
    expect(within(dialog).getByTestId("scan-folder-folder").textContent).toContain("Documents/Private");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Home" } });
    fireEvent.change(within(dialog).getByLabelText("Tag"), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lists()).toHaveLength(2));
    expect(requests(fetchMock, "PUT", "/files/settings")[1].body.scan_folders[1]).toEqual({ id: "sfA", name: "Home", folder_id: 2, tag_id: null });

    await waitFor(() => expect(screen.getByRole("button", { name: "Remove Company" })).toBeTruthy());
    act(() => fireEvent.click(screen.getByRole("button", { name: "Remove Company" })));
    await waitFor(() => expect(lists()).toHaveLength(3));
    expect(lists()[2]).toEqual(["Home"]);
  });

  it("names an entry after a folder made in the picker, and says a missing name instead of a Save that does nothing", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS });
    renderSettings();
    await waitFor(() => expect((screen.getByRole("button", { name: "Add scan folder" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Add scan folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Add scan folder" });

    // Save without a name: told so, nothing sent.
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    expect(within(dialog).getByRole("alert").textContent).toBe("Enter a name");
    expect(within(dialog).getByLabelText("Name").getAttribute("aria-invalid")).toBe("true");
    expect(requests(fetchMock, "PUT", "/files/settings")).toHaveLength(0);

    // A new folder made and chosen in the picker gives the name.
    fireEvent.click(within(dialog).getByTestId("scan-folder-folder"));
    const picker = await screen.findByTestId("scan-folder-picker");
    fireEvent.click(await within(picker).findByRole("button", { name: "New folder" }));
    fireEvent.change(within(picker).getByLabelText("Folder name"), { target: { value: "Scans" } });
    fireEvent.click(within(picker).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(within(picker).getByRole("navigation", { name: "Path" }).textContent).toContain("Scans"));
    fireEvent.click(within(picker).getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("Scans"));
    expect(within(dialog).queryByRole("alert")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add scan folder" })).toBeNull());
    const put = requests(fetchMock, "PUT", "/files/settings");
    expect(put).toHaveLength(1);
    expect(put[0].body.scan_folders).toEqual([{ name: "Scans", folder_id: expect.any(Number), tag_id: null }]);
    await waitFor(() => expect(rows()).toEqual([expect.stringContaining("Scans")]));
  });

  it("keeps a name typed before the folder is picked", async () => {
    stubFilesServer({ items: ITEMS });
    renderSettings();
    await waitFor(() => expect((screen.getByRole("button", { name: "Add scan folder" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Add scan folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Add scan folder" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Work" } });
    fireEvent.click(within(dialog).getByTestId("scan-folder-folder"));
    const picker = await screen.findByTestId("scan-folder-picker");
    fireEvent.click(await within(picker).findByRole("button", { name: "Company" }));
    await waitFor(() => expect(within(picker).getByRole("navigation", { name: "Path" }).textContent).toContain("Company"));
    fireEvent.click(within(picker).getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect(within(dialog).getByTestId("scan-folder-folder").textContent).toContain("Company"));
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("Work");
  });

  it("says a refused or unreadable answer and lets Save be pressed again", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS });
    // A proxy in front answering the save with HTML.
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } })) : fetchMock(input, init),
    );
    renderSettings();
    await waitFor(() => expect((screen.getByRole("button", { name: "Add scan folder" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Add scan folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Add scan folder" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Work" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1));
    expect(toasts.error.mock.calls[0][0]).toContain("Could not save");
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole("dialog", { name: "Add scan folder" })).toBeTruthy();
  });

  it("gives up on a save with no answer, so Save is not greyed out for good", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS });
    // A save that never gets an answer (only the cancel ends it).
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
        : fetchMock(input, init),
    );
    renderSettings();
    await waitFor(() => expect((screen.getByRole("button", { name: "Add scan folder" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Add scan folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Add scan folder" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Work" } });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(FILES_SETTINGS_TIMEOUT_MS);
      });
      await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1));
      expect(toasts.error.mock.calls[0][0]).toContain("Could not reach the server");
      await waitFor(() => expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });

  it("a save that ends after its dialog was closed does not close the one opened since", async () => {
    const { fetchMock } = stubFilesServer({ items: ITEMS, scanFolders: [PRIVATE] });
    let answer: () => void = () => {};
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? new Promise<Response>((resolve) => (answer = () => resolve(fetchMock(input, init)))) : fetchMock(input, init),
    );
    renderSettings();
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Add scan folder" }));
    const added = await screen.findByRole("dialog", { name: "Add scan folder" });
    fireEvent.change(within(added).getByLabelText("Name"), { target: { value: "Work" } });
    fireEvent.click(within(added).getByRole("button", { name: "Save" }));
    fireEvent.click(within(added).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add scan folder" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Edit Private" }));
    await screen.findByRole("dialog", { name: "Edit scan folder" });
    await act(async () => answer());
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByRole("dialog", { name: "Edit scan folder" })).toBeTruthy();
  });

  it("stops adding at twelve", async () => {
    const many = Array.from({ length: 12 }, (_, i): ScanFolder => ({ id: `s${i}`, name: `F${i}`, folder_id: null, folder_path: null, tag: null, broken: false }));
    stubFilesServer({ items: ITEMS, scanFolders: many });
    renderSettings();
    await waitFor(() => expect(rows()).toHaveLength(12));
    expect((screen.getByRole("button", { name: "Add scan folder" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
