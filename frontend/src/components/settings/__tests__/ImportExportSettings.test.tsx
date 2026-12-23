import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import type { MailImportJob } from "@/types/generated/MailImportJob";
import { ImportExportSettings } from "../import/ImportExportSettings";
import { FeatureImportExport } from "../import/FeatureImportExport";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: api.get,
  apiPost: api.post,
  apiDelete: api.del,
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));

let caps: string[] = [];

const job = (over: Partial<MailImportJob> = {}): MailImportJob => ({
  id: "j1",
  state: "running",
  source: { kind: "upload", name: "work.pst" },
  format: "pst",
  dry_run: false,
  folders: [],
  prefix: null,
  counts: { imported: 3, already_here: 1, deleted_here: 0, drafts: 0, spam_trash: 0, chats: 0, deleted: 0, not_mail: 0, too_large: 0, failed: 0 },
  processed: 4,
  total: 8,
  bytes_total: 0,
  bytes_done: 0,
  current: "Inbox",
  error: null,
  failures: [],
  cancel_requested: false,
  created_at: "2026-12-01T10:00:00Z",
  finished_at: null,
  ...over,
});

let jobs: MailImportJob[] = [];

function serve() {
  api.get.mockImplementation(async (path: string) => {
    if (path === "/health") return { status: "ok", capabilities: caps };
    if (path === "/mail-import")
      return { jobs, uploads: [{ id: "u1", name: "work.pst", size: 2048, received: 2048, complete: true, created_at: 0 }], server_files: [], max_upload_bytes: 1 << 30, max_chunk_bytes: 1 << 20 };
    if (path.startsWith("/mail-import/jobs/")) return jobs[0];
    if (path.startsWith("/fetch-accounts")) return { accounts: [], lmtp: false, allow_plain: false };
    if (path === "/files/import") return { jobs: [], max_archive_bytes: 1 << 30, google_configured: false };
    return { jobs: [], accounts: [], folders: [], keys: [] };
  });
}

function renderPage(node = <ImportExportSettings />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

describe("Settings → Import & export", () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    api.del.mockReset();
    jobs = [];
    caps = ["fetch_accounts", "files", "notebook", "pgp"];
    serve();
    act(() => useUiStore.getState().setSettingsTabQuery("import", ""));
  });

  it("offers the sources this server has, and a search result opens one", async () => {
    renderPage();
    await screen.findByRole("button", { name: /Outlook data file/ });
    for (const s of ["gmail", "takeout", "drive", "mbox", "eml", "vcf", "csv", "ics", "trilium", "pgp"]) {
      expect(screen.getAllByTestId("import-source").some((b) => b.dataset.source === s), s).toBe(true);
    }
    act(() => useSettingsTarget.getState().request("setting-import-pst"));
    await waitFor(() => expect(useUiStore.getState().settingsQuery).toBe("source=pst"));
    const panel = await screen.findByTestId("import-source-panel");
    expect(panel.dataset.source).toBe("pst");
    expect(document.getElementById("setting-import-pst")).not.toBeNull();
    expect(within(panel).getByTestId("mail-file-upload")).toBeTruthy();
  });

  it("looks at a file, shows its folders and room, and starts the import with the folders chosen", async () => {
    act(() => useUiStore.getState().setSettingsTabQuery("import", "source=pst"));
    api.post.mockImplementation(async (path: string) => {
      if (path === "/mail-import/inspect")
        return {
          name: "work.pst",
          format: "pst",
          folders: [
            { name: "Inbox", role: "inbox", target: "INBOX", labels: false, chosen: true, new_here: false, bytes: 1000, messages: 5 },
            { name: "Deleted Items", role: "trash", target: "Trash", labels: false, chosen: false, new_here: false, bytes: 500, messages: 2 },
            { name: "Projects", role: "other", target: "Projects", labels: false, chosen: true, new_here: true, bytes: 500, messages: 3 },
          ],
          prefix: null,
          bytes_needed: 2048,
          room: 1000,
          no_room: true,
        };
      if (path === "/mail-import/jobs") return job();
      return {};
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    const plan = await screen.findByTestId("mail-import-plan");
    expect(api.post).toHaveBeenCalledWith("/mail-import/inspect", { source: { upload: "u1" }, prefix: undefined });
    expect(within(plan).getByText(/Into Projects \(new\)/)).toBeTruthy();
    expect(within(plan).getByTestId("mail-import-no-room")).toBeTruthy();
    fireEvent.click(within(plan).getByRole("checkbox", { name: /Projects/ }));
    fireEvent.click(within(plan).getByRole("button", { name: "Start anyway" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/mail-import/jobs", expect.objectContaining({ force: true })));
    const body = api.post.mock.calls.find((c) => c[0] === "/mail-import/jobs")![1];
    expect(body.source).toEqual({ upload: "u1" });
    expect(body.folders).toEqual([
      { name: "Inbox", chosen: true },
      { name: "Deleted Items", chosen: false },
      { name: "Projects", chosen: false },
    ]);
  });

  it("shows a running import with its progress and Stop, and polls it", async () => {
    jobs = [job()];
    act(() => useUiStore.getState().setSettingsTabQuery("import", "source=pst"));
    api.post.mockResolvedValue(job({ cancel_requested: true }));
    renderPage();
    const card = await screen.findByTestId("mail-import-job");
    expect(within(card).getByText(/4 of 8 messages/)).toBeTruthy();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/mail-import/jobs/j1"));
    fireEvent.click(within(card).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/mail-import/jobs/j1/stop", {}));
    // The import is on top of the page too, with a way to its source.
    expect(screen.getAllByTestId("running-import").length).toBeGreaterThan(0);
  });

  it("Paperless-ngx: the form waits for the imports, so it has the last server's address", async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path === "/health") return { status: "ok", capabilities: caps };
      if (path === "/files/import")
        return {
          jobs: [{ id: 5, kind: "paperless", state: "done", dry_run: false, source_url: "https://paperless.example.com", needs_token: true, options: { archive_current: false, per_type: true }, report: null, counts: { files: 0, done: 0, skipped: 0, failed: 0, bytes: 0 }, reasons: {}, not_imported: [] }],
          max_archive_bytes: 1 << 30,
          google_configured: false,
          paperless: true,
          paperless_private_hosts: true,
        };
      return { jobs: [], accounts: [], folders: [], keys: [] };
    });
    act(() => useUiStore.getState().setSettingsTabQuery("import", "source=paperless"));
    renderPage();
    const form = await screen.findByTestId("paperless-form");
    expect((within(form).getByLabelText("Server address") as HTMLInputElement).value).toBe("https://paperless.example.com");
    expect((within(form).getByLabelText("A folder per document type") as HTMLInputElement).checked).toBe(true);
    expect(within(form).queryByText(/FILES_IMPORT_ALLOWED_PRIVATE_HOSTS/)).toBeNull();
  });

  it("leaves out what the server does not offer (the demo: no mail from files, no other accounts)", async () => {
    caps = ["demo"];
    renderPage();
    await screen.findByTestId("import-demo-note");
    const sources = screen.getAllByTestId("import-source").map((b) => b.dataset.source);
    expect(sources).toEqual(["vcf", "csv", "ics"]);
  });

  it("a feature's section lists its sources and opens the page at one", async () => {
    renderPage(<FeatureImportExport feature="contacts" />);
    const vcf = await screen.findByRole("button", { name: ".vcf" });
    await screen.findByRole("button", { name: "Takeout" });
    expect(screen.getAllByTestId("feature-import-source").map((b) => b.dataset.source)).toEqual(["vcf", "csv", "gmail", "takeout"]);
    fireEvent.click(vcf);
    expect(useUiStore.getState().settingsTab).toBe("import");
    expect(useUiStore.getState().settingsQuery).toBe("source=vcf");
  });
});
