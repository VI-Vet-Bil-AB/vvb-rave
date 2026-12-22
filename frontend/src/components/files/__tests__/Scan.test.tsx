import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onAppMessage, resetAppCapabilities, takePendingScan } from "@/lib/nativeBridge";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { resetUploads, useUploadStore } from "@/stores/useUploadStore";
import { expectNoAxeViolations } from "@/test/dialog";
import { installFakeBridge, type FakeBridge } from "@/test/fakeNativeBridge";
import { entry, stubFilesServer, TAGS } from "@/test/filesServer";
import { fakeViewport, resetViewport } from "@/test/viewport";
import type { CollectedUpload } from "@/lib/filesUpload";
import type { UploadOptions } from "@/stores/useUploadStore";
import type { ScanFolder } from "@/types/files";
import { FilesPanel } from "../FilesPanel";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const ITEMS = [entry({ id: 1, name: "Projects", kind: "folder" }), entry({ id: 2, name: "Receipts", kind: "folder" }), entry({ id: 5, name: "notes.txt", parent_id: 1 })];
const PDF = { name: "scan.pdf", type: "application/pdf", data: "JVBERi0xLjcK" };
const PAGE = { name: "scan-1.jpg", type: "image/jpeg", data: "/9j/4AAQ" };
const SCAN_FOLDERS: ScanFolder[] = [
  { id: "sfA", name: "Private", folder_id: 1, folder_path: "Projects", tag: TAGS[0], broken: false },
  { id: "sfB", name: "Company", folder_id: 2, folder_path: "Receipts", tag: TAGS[1], broken: false },
  { id: "sfC", name: "Old", folder_id: 99, folder_path: null, tag: null, broken: true },
];

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FilesPanel />
    </QueryClientProvider>,
  );
}

/** The Android app around the page, listened to (as useNativeBridge does), saying whether it can scan. */
function inApp(scan = true): { app: FakeBridge; off: () => void } {
  const app = installFakeBridge();
  const off = onAppMessage(() => {});
  app.send({ type: "capabilities", bridge_login: false, scan });
  return { app, off };
}

async function openUploadMenu() {
  const button = await screen.findByTestId("files-upload-button");
  fireEvent.pointerDown(button, { button: 0, pointerType: "mouse" });
  return screen.findByRole("menu");
}

describe("Scan in Files", () => {
  let env: { app: FakeBridge; off: () => void } | null = null;
  let enqueue: ReturnType<typeof vi.fn<(upload: CollectedUpload, parent: number | null, options?: UploadOptions) => void>>;

  beforeEach(() => {
    fakeViewport(1280, 800);
    useAuthStore.setState({ accounts: [{ id: "a1", email: "alice@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
    act(() => useUiStore.setState({ viewMode: "files", filesPlace: null }));
    resetUploads();
    enqueue = vi.fn();
    useUploadStore.setState({ enqueue });
    localStorage.clear();
    Object.values(toasts).forEach((f) => f.mockClear());
  });
  afterEach(() => {
    env?.off();
    env?.app.remove();
    env = null;
    resetAppCapabilities();
    takePendingScan();
    vi.unstubAllGlobals();
    resetViewport();
  });

  it("is not offered in a browser, nor by an app that cannot scan", async () => {
    stubFilesServer({ items: ITEMS });
    const { unmount } = renderPanel();
    let menu = await openUploadMenu();
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Upload files", "Upload a folder"]);
    unmount();

    env = inApp(false);
    renderPanel();
    menu = await openUploadMenu();
    expect(within(menu).queryByRole("menuitem", { name: "Scan a document" })).toBeNull();
  });

  it("scans in the app, asks for the name in the folder open and uploads it there", async () => {
    env = inApp();
    stubFilesServer({ items: ITEMS });
    act(() => useUiStore.setState({ filesPlace: "1" }));
    renderPanel();
    await waitFor(() => expect(screen.getByRole("navigation", { name: "Path" }).textContent).toContain("Projects"));
    fireEvent.click(within(await openUploadMenu()).getByRole("menuitem", { name: "Scan a document" }));
    expect(env.app.sent.at(-1)).toMatchObject({ type: "scan" });
    const id = (env.app.sent.at(-1) as { id: string }).id;
    act(() => env!.app.send({ type: "scan-result", id, status: "ok", method: "scanner", files: [PDF] }));

    const dialog = await screen.findByRole("dialog", { name: "Save the scan" });
    await expectNoAxeViolations(dialog);
    const name = within(dialog).getByLabelText("Name") as HTMLInputElement;
    expect(name.value).toMatch(/^Scan \d{4}-\d\d-\d\d \d\d\.\d\d$/);
    expect(within(dialog).getByText(/One PDF/)).toBeTruthy();
    // It starts in the folder open.
    await waitFor(() => expect(within(dialog).getByRole("navigation", { name: "Path" }).textContent).toContain("Projects"));
    fireEvent.change(name, { target: { value: "Invoice March.pdf" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save here" }));

    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    const [upload, parent] = enqueue.mock.calls[0];
    expect(parent).toBe(1);
    expect(upload.items.map((i) => [i.path, i.file.type])).toEqual([["Invoice March.pdf", "application/pdf"]]);
    expect(localStorage.getItem("rave-scan-folder")).toBe("1");
    expect(screen.queryByRole("dialog", { name: "Save the scan" })).toBeNull();
  });

  it("says why nothing came, and nothing when the scan was cancelled", async () => {
    env = inApp();
    stubFilesServer({ items: ITEMS });
    renderPanel();
    for (const [status, message] of [
      ["unsupported", "This phone cannot scan (no camera app)."],
      ["too-large", "The scan is too large (at most 50 MB)."],
      ["cancelled", null],
    ] as const) {
      toasts.error.mockClear();
      fireEvent.click(within(await openUploadMenu()).getByRole("menuitem", { name: "Scan a document" }));
      const id = (env.app.sent.at(-1) as { id: string }).id;
      act(() => env!.app.send({ type: "scan-result", id, status }));
      if (message) await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(message));
      else await new Promise((r) => setTimeout(r, 0));
      if (!message) expect(toasts.error).not.toHaveBeenCalled();
    }
    expect(screen.queryByRole("dialog", { name: "Save the scan" })).toBeNull();
  });

  it("takes a scan from the app's shortcut into the folder the last scan went to, a page a picture", async () => {
    env = inApp();
    localStorage.setItem("rave-scan-folder", "2");
    stubFilesServer({ items: ITEMS });
    renderPanel();
    act(() => env!.app.send({ type: "scan-result", id: "", status: "ok", method: "camera", files: [PAGE, { ...PAGE, name: "scan-2.jpg" }] }));
    const dialog = await screen.findByRole("dialog", { name: "Save the scan" });
    expect(within(dialog).getByText(/2 pictures, one per page/)).toBeTruthy();
    await waitFor(() => expect(within(dialog).getByRole("navigation", { name: "Path" }).textContent).toContain("Receipts"));
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Letter" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save here" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    const [upload, parent] = enqueue.mock.calls[0];
    expect(parent).toBe(2);
    expect(upload.items.map((i) => i.path)).toEqual(["Letter (1).jpg", "Letter (2).jpg"]);
    // Files goes to where the scan went.
    expect(useUiStore.getState().filesPlace).toBe("2");
  });

  it("starts at the top when the last folder is gone", async () => {
    env = inApp();
    localStorage.setItem("rave-scan-folder", "99");
    stubFilesServer({ items: ITEMS });
    renderPanel();
    act(() => env!.app.send({ type: "scan-result", id: "", status: "ok", method: "scanner", files: [PDF] }));
    const dialog = await screen.findByRole("dialog", { name: "Save the scan" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save here" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue.mock.calls[0][1]).toBeNull();
  });

  it("offers the scan folders as chips: one chosen goes to its folder and tags the files, the last used comes chosen", async () => {
    env = inApp();
    stubFilesServer({ items: ITEMS, scanFolders: SCAN_FOLDERS });
    renderPanel();
    const scan = async () => {
      fireEvent.click(within(await openUploadMenu()).getByRole("menuitem", { name: "Scan a document" }));
      const id = (env!.app.sent.at(-1) as { id: string }).id;
      act(() => env!.app.send({ type: "scan-result", id, status: "ok", method: "scanner", files: [PDF] }));
      return screen.findByRole("dialog", { name: "Save the scan" });
    };
    let dialog = await scan();
    const chips = within(dialog).getByRole("group", { name: "Scan folders" });
    // The broken one is not offered; none was used yet.
    expect(within(chips).getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["Private", "false"],
      ["Company", "false"],
      ["Another folder", "true"],
    ]);
    fireEvent.click(within(chips).getByRole("button", { name: "Private" }));
    await waitFor(() => expect(within(dialog).getByRole("navigation", { name: "Path" }).textContent).toContain("Projects"));
    expect(within(dialog).getByText("Tagged Receipts")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save to Private" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue.mock.calls[0][1]).toBe(1);
    expect(enqueue.mock.calls[0][2]).toEqual({ tagId: "t1" });
    expect(localStorage.getItem("rave-scan-preset")).toBe("sfA");

    // The next scan starts with it; going elsewhere leaves it, and no tag.
    act(() => useUiStore.setState({ filesPlace: null }));
    dialog = await scan();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Private" }).getAttribute("aria-pressed")).toBe("true"));
    await waitFor(() => expect(within(dialog).getByRole("navigation", { name: "Path" }).textContent).toContain("Projects"));
    fireEvent.click(within(within(dialog).getByRole("navigation", { name: "Path" })).getByRole("button", { name: "My files" }));
    expect(within(dialog).getByRole("button", { name: "Private" }).getAttribute("aria-pressed")).toBe("false");
    expect(within(dialog).getByRole("button", { name: "Another folder" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save here" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(2));
    expect(enqueue.mock.calls[1][1]).toBeNull();
    expect(enqueue.mock.calls[1][2]).toBeUndefined();
    expect(localStorage.getItem("rave-scan-preset")).toBe("");
  });

  it("saves a scan from a scan folder's shortcut into that folder with its tag, after the name is confirmed", async () => {
    env = inApp();
    localStorage.setItem("rave-scan-preset", "sfA");
    stubFilesServer({ items: ITEMS, scanFolders: SCAN_FOLDERS });
    renderPanel();
    act(() => env!.app.send({ type: "scan-result", id: "", status: "ok", method: "scanner", files: [PDF], preset: "sfB" }));
    const dialog = await screen.findByRole("dialog", { name: "Save the scan" });
    expect(within(dialog).getByRole("button", { name: "Company" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(within(dialog).getByRole("navigation", { name: "Path" }).textContent).toContain("Receipts"));
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Invoice" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save to Company" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    const [upload, parent, options] = enqueue.mock.calls[0];
    expect([upload.items.map((i) => i.path), parent, options]).toEqual([["Invoice.pdf"], 2, { tagId: "t2" }]);
    expect(useUiStore.getState().filesPlace).toBe("2");
  });

  it("falls back to the last folder when the shortcut's scan folder is broken or gone", async () => {
    env = inApp();
    localStorage.setItem("rave-scan-folder", "2");
    stubFilesServer({ items: ITEMS, scanFolders: SCAN_FOLDERS });
    renderPanel();
    act(() => env!.app.send({ type: "scan-result", id: "", status: "ok", method: "scanner", files: [PDF], preset: "sfC" }));
    const dialog = await screen.findByRole("dialog", { name: "Save the scan" });
    expect(within(dialog).getByRole("button", { name: "Another folder" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(within(dialog).getByRole("navigation", { name: "Path" }).textContent).toContain("Receipts"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save here" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue.mock.calls[0].slice(1)).toEqual([2, undefined]);
  });

  it("is in the ＋ sheet on a phone", async () => {
    fakeViewport(390, 844);
    env = inApp();
    stubFilesServer({ items: ITEMS });
    renderPanel();
    fireEvent.click(await screen.findByTestId("files-fab"));
    const sheet = await screen.findByTestId("files-new-sheet");
    fireEvent.click(within(sheet).getByRole("button", { name: "Scan a document" }));
    await waitFor(() => expect(env!.app.sent.at(-1)).toMatchObject({ type: "scan" }));
  });
});
