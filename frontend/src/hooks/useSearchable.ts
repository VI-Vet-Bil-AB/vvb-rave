"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost } from "@/lib/api";
import type { SearchableCheckResponse, SearchableJob, SearchableJobsResponse, SearchableReadAgainResponse, SearchableScope } from "@/types/files";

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
};

/** How often a check with PDFs not looked at yet is asked again, at most. */
const UNKNOWN_RETRIES = 5;

/**
 * Of the files `ids`: those *Make searchable* is offered on (a picture, a
 * scanned PDF without text, not made before), and those *Read the text
 * again* runs the OCR on (scans and pictures, with text or not). PDFs the
 * server has not looked at yet are asked about again a few times.
 */
export function useSearchableCheck(ids: number[], enabled = true): { candidates: Set<number>; rereadable: Set<number> } {
  const sorted = [...new Set(ids)].sort((a, b) => a - b).slice(0, 1000);
  const { data } = useQuery({
    queryKey: searchableKeys.check(sorted),
    queryFn: () => apiPost<SearchableCheckResponse>("/files/searchable/check", { ids: sorted }),
    enabled: enabled && sorted.length > 0,
    staleTime: 60_000,
    refetchInterval: (q) => ((q.state.data?.unknown.length ?? 0) > 0 && q.state.dataUpdateCount <= UNKNOWN_RETRIES ? 3000 : false),
  });
  return { candidates: new Set(data?.candidates ?? []), rereadable: new Set(data?.rereadable ?? []) };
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
