"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost } from "@/lib/api";
import type { FilesImportListResponse, FilesImportStartResponse, FilesImportView, PaperlessImportBody } from "@/types/files";

/*
 * Imports into Files (issue #79): `/api/files/import` (backend
 * routes/files_import.rs): a Google account's Drive, a Takeout archive, or
 * a Paperless-ngx server.
 * The list is polled while an import runs.
 */

export const FILES_IMPORT = ["files-import"] as const;

export function useFilesImports(enabled = true) {
  return useQuery({
    queryKey: FILES_IMPORT,
    queryFn: () => apiGet<FilesImportListResponse>("/files/import"),
    enabled,
    refetchInterval: (q) => (q.state.data?.jobs.some((j) => j.state === "running") ? 3000 : false),
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: FILES_IMPORT });
    void qc.invalidateQueries({ queryKey: ["files"] });
  };
}

/** The top folder's names, in the user's language (the server keeps them). */
export interface ImportFolderNames {
  folder: string;
  shared_folder?: string;
}

export function useStartDriveImport() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (b: { account_id: number; shared: boolean } & ImportFolderNames) =>
      apiPost<FilesImportStartResponse>("/files/import/drive", { ...b }),
    onSuccess: refresh,
  });
}

/** Import (or dry-run) a Paperless-ngx server; the server checks the token first. */
export function useStartPaperlessImport() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (b: PaperlessImportBody) => apiPost<FilesImportView>("/files/import/paperless", b),
    onSuccess: refresh,
  });
}

export function useStopImport() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: number) => apiPost<FilesImportView>(`/files/import/${id}/stop`, {}), onSuccess: refresh });
}

export function useResumeImport() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: number) => apiPost<FilesImportView>(`/files/import/${id}/resume`, {}), onSuccess: refresh });
}

export function useRemoveImport() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: number) => apiDelete(`/files/import/${id}`), onSuccess: refresh });
}

/** The import of one Google account's Drive (by its address), if any. */
export function driveImportOf(jobs: FilesImportView[] | undefined, email: string): FilesImportView | undefined {
  const e = email.trim().toLowerCase();
  return jobs?.find((j) => j.kind === "drive" && (j.account_email ?? "").trim().toLowerCase() === e);
}

/** How far an import is, 0–100 (the bytes when known, else the files). */
export function importPercent(j: FilesImportView): number {
  const c = j.counts;
  if (j.state === "done") return 100;
  if (j.dry_run) {
    const r = j.report;
    return r && r.documents > 0 ? Math.min(99, Math.floor((r.listed / r.documents) * 100)) : 0;
  }
  if (j.phase === "list" || c.files === 0) return 0;
  const settled = c.done + c.skipped + c.failed;
  return Math.min(99, Math.floor((settled / c.files) * 100));
}
