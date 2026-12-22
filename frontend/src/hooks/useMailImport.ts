"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost } from "@/lib/api";
import type { MailImportInspectBody } from "@/types/generated/MailImportInspectBody";
import type { MailImportInspectResponse } from "@/types/generated/MailImportInspectResponse";
import type { MailImportJob } from "@/types/generated/MailImportJob";
import type { MailImportListResponse } from "@/types/generated/MailImportListResponse";
import type { MailImportStartBody } from "@/types/generated/MailImportStartBody";

/*
 * Mail imported from a file (Takeout, mbox, .eml, .pst): `/api/mail-import`
 * (backend routes/mail_import.rs). There is no push event for it: a running
 * import is polled.
 */

export const mailImportKeys = {
  all: ["mail-import"] as const,
  list: () => [...mailImportKeys.all, "list"] as const,
  job: (id: string) => [...mailImportKeys.all, "job", id] as const,
};

/** How often a running import is asked how far it is. */
export const MAIL_IMPORT_POLL_MS = 2000;

/** The imports, uploads and files on the server; asked again while one runs. */
export function useMailImports(enabled = true) {
  return useQuery({
    queryKey: mailImportKeys.list(),
    queryFn: () => apiGet<MailImportListResponse>("/mail-import"),
    enabled,
    refetchInterval: (q) => (q.state.data?.jobs.some((j) => j.state === "running") ? MAIL_IMPORT_POLL_MS * 5 : false),
  });
}

/** One import, polled while it runs (`GET /api/mail-import/jobs/{id}`). */
export function useMailImportJob(id: string, running: boolean) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: mailImportKeys.job(id),
    queryFn: async () => {
      const job = await apiGet<MailImportJob>(`/mail-import/jobs/${encodeURIComponent(id)}`);
      // Ended: the list (and its uploads) is current again.
      if (job.state !== "running") void qc.invalidateQueries({ queryKey: mailImportKeys.list() });
      return job;
    },
    enabled: running,
    refetchInterval: (q) => ((q.state.data?.state ?? "running") === "running" ? MAIL_IMPORT_POLL_MS : false),
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: mailImportKeys.all });
}

/** Look at a file: its format, folders and where each goes, the room needed and free. */
export function useInspectMailFile() {
  return useMutation({
    mutationFn: (body: MailImportInspectBody) => apiPost<MailImportInspectResponse>("/mail-import/inspect", { ...body }),
  });
}

export function useStartMailImport() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: MailImportStartBody) => apiPost<MailImportJob>("/mail-import/jobs", { ...body }),
    onSuccess: refresh,
  });
}

export function useStopMailImport() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => apiPost<MailImportJob>(`/mail-import/jobs/${encodeURIComponent(id)}/stop`, {}),
    onSuccess: refresh,
  });
}

export function useResumeMailImport() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => apiPost<MailImportJob>(`/mail-import/jobs/${encodeURIComponent(id)}/resume`, {}),
    onSuccess: refresh,
  });
}

/** Forget an import that has ended (its upload goes with it). */
export function useRemoveMailImport() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/mail-import/jobs/${encodeURIComponent(id)}`),
    onSuccess: refresh,
  });
}

/** Remove an upload no import uses (an unfinished one given up). */
export function useRemoveMailUpload() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/mail-import/uploads/${encodeURIComponent(id)}`),
    onSuccess: refresh,
  });
}

/** How far an import is, in percent: by messages where the file says how many (pst), else by bytes read (mbox). */
export function mailImportPercent(job: Pick<MailImportJob, "state" | "processed" | "total" | "bytes_done" | "bytes_total">): number | null {
  if (job.state === "done") return 100;
  if (job.total > 0) return Math.min(99, Math.floor((job.processed / job.total) * 100));
  if (job.bytes_total > 0) return Math.min(99, Math.floor((job.bytes_done / job.bytes_total) * 100));
  return null;
}
