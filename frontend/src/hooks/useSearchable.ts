"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost } from "@/lib/api";
import type { FileTextResponse, SearchableCheckResponse, SearchableJob, SearchableJobsResponse, SearchableReadAgainResponse, SearchableScope } from "@/types/files";

/*
 * *Make searchable* on files already in Files: `/api/files/searchable`
 * (backend routes/files_searchable.rs). Which files it is offered on, and
 * its background jobs (polled while one runs). Under ["files", ...], so a
 * change to Files asks again.
 */

export const searchableKeys = {
  all: ["files", "searchable"] as const,
  check: (ids: number[]) => [...searchableKeys.all, "check", ids] as const,
  jobs: () => [...searchableKeys.all, "jobs"] as const,
  text: (id: number) => ["files", "text", id] as const,
};

/** How often a text not read yet (or being read again) is asked for again. */
const TEXT_POLL_MS = 5000;

/**
 * The text the Files search read from a file (`GET /api/files/{id}/text`),
 * fetched only when `enabled` (its section is open). Asked again while it
 * waits to be read or is read again; under ["files", ...], so a change to
 * Files (and *Read the text again*) asks again.
 */
export function useFileText(id: number, enabled: boolean, path?: string) {
  return useQuery({
    // `path`: elsewhere than My files (a share's file for its recipient).
    queryKey: path ? ["files", "text-at", path] : searchableKeys.text(id),
    queryFn: () => apiGet<FileTextResponse>(path ?? `/files/${id}/text`),
    enabled,
    refetchInterval: (q) => (q.state.data?.state === "pending" || q.state.data?.reading_again ? TEXT_POLL_MS : false),
  });
}

/** How often a check with PDFs not looked at yet is asked again, at most. */
const UNKNOWN_RETRIES = 5;
/** Files one check asks about at most (the server's `MAX_CHECK`): more are asked in chunks. */
export const CHECK_CHUNK = 1000;

/**
 * Of the files `ids`: those *Make searchable* is offered on (a picture, a
 * scanned PDF without text, not made before), and those *Read the text
 * again* runs the OCR on (scans and pictures, with text or not). PDFs the
 * server has not looked at yet are asked about again a few times. A long
 * list is asked about in chunks of [`CHECK_CHUNK`].
 */
export function useSearchableCheck(ids: number[], enabled = true): { candidates: Set<number>; rereadable: Set<number> } {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const chunks: number[][] = [];
  for (let i = 0; i < sorted.length; i += CHECK_CHUNK) chunks.push(sorted.slice(i, i + CHECK_CHUNK));
  const results = useQueries({
    queries: chunks.map((chunk) => ({
      queryKey: searchableKeys.check(chunk),
      queryFn: () => apiPost<SearchableCheckResponse>("/files/searchable/check", { ids: chunk }),
      enabled,
      staleTime: 60_000,
      refetchInterval: (q: { state: { data?: SearchableCheckResponse; dataUpdateCount: number } }) =>
        (q.state.data?.unknown.length ?? 0) > 0 && q.state.dataUpdateCount <= UNKNOWN_RETRIES ? 3000 : false,
    })),
  });
  return {
    candidates: new Set(results.flatMap((r) => r.data?.candidates ?? [])),
    rereadable: new Set(results.flatMap((r) => r.data?.rereadable ?? [])),
  };
}

/**
 * *Read the text again*: the Files search reads these files again, the OCR
 * too, in the background. Their text in search and details follows when
 * it is read.
 */
export function useReadAgain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: number[]) => apiPost<SearchableReadAgainResponse>("/files/searchable/read-again", { ids }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["files"] }),
  });
}

export function useSearchableJobs(enabled = true) {
  return useQuery({
    queryKey: searchableKeys.jobs(),
    queryFn: () => apiGet<SearchableJobsResponse>("/files/searchable/jobs"),
    enabled,
    refetchInterval: (q) => (q.state.data?.jobs.some((j) => j.state === "running") ? 2000 : false),
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: searchableKeys.all });
}

/** Start (or add to the running job): a file, a selection, a folder, or all files. */
export function useStartSearchable() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (scope: SearchableScope) => apiPost<SearchableJob>("/files/searchable/jobs", scope), onSuccess: refresh });
}

export function useStopSearchable() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: string) => apiPost<SearchableJob>(`/files/searchable/jobs/${id}/stop`, {}), onSuccess: refresh });
}

export function useResumeSearchable() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: string) => apiPost<SearchableJob>(`/files/searchable/jobs/${id}/resume`, {}), onSuccess: refresh });
}

export function useDismissSearchable() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: string) => apiDelete(`/files/searchable/jobs/${id}`), onSuccess: refresh });
}

/** How far a job has come, 0–100. */
export function searchablePercent(j: SearchableJob): number {
  return j.total > 0 ? Math.min(100, Math.round((j.done / j.total) * 100)) : 100;
}
