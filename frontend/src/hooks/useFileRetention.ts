"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "@/lib/api";
import { createReauthStore, withReauth } from "@/hooks/useReauth";
import type { LockedFolder, RetentionAnswer } from "@/types/files";

/** The longest retention lock a folder takes (backend files/retention_lock.rs MAX_YEARS). */
export const MAX_RETENTION_YEARS = 30;

const RETENTION = ["files", "retention"] as const;

/**
 * Shortening a folder's retention lock or turning it off wants the password
 * again (401 REAUTH_REQUIRED); the prompt is `RetentionReauthDialog`.
 */
export const useRetentionReauthStore = createReauthStore();

/** Every folder with a retention lock of its own (Settings → Files). */
export function useRetentionLocks(enabled = true) {
  return useQuery({
    queryKey: RETENTION,
    queryFn: () => apiGet<LockedFolder[]>("/files/retention"),
    enabled,
  });
}

/** Set, change or turn off (`years: null`) a folder's lock. */
export function useSetRetention() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, years }: { id: number; years: number | null }) =>
      withReauth(useRetentionReauthStore, () => apiPut<RetentionAnswer>(`/files/${id}/retention`, { years })),
    // Folder rows, details and every held file's "kept until" change with it.
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["files"] }),
  });
}
