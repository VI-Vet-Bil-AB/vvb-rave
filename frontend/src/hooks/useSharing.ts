"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";

/**
 * Sharing across kinds (backend routes/sharing.rs): the people to suggest
 * in a share dialog and the overview in Settings → Sharing.
 */

export type SharePlace = "calendar" | "files" | "mailbox";

/** Someone the user already shares with (never a list of the server's users). */
export interface SharePerson {
  login: string;
  seen_in: SharePlace[];
}

export const sharingKeys = {
  all: ["sharing"] as const,
  people: (q: string) => [...sharingKeys.all, "people", q] as const,
  overview: () => [...sharingKeys.all, "overview"] as const,
};

/** People the user shares with whose login starts with `q`. */
export function useSharePeople(q: string, enabled = true) {
  return useQuery({
    queryKey: sharingKeys.people(q),
    queryFn: () => apiGet<{ people: SharePerson[] }>(`/sharing/people?q=${encodeURIComponent(q)}&limit=8`).then((r) => r.people),
    enabled: enabled && q.length > 0,
    staleTime: 30_000,
    retry: false,
  });
}
