"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import type { ShareKind, ShareLevel } from "@/lib/sharing";
import type { LinkEntry } from "@/types/files";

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

/** Someone with access to a thing the user shares. */
export interface SharingItemPerson {
  /** The share's id (calendars, Files). */
  id?: string;
  who: string;
  level: ShareLevel | null;
  raw_level: string;
  last_access_at?: number;
}

/** One shared thing in the overview. */
export interface SharingItem {
  kind: ShareKind;
  /**
   * What the kind's routes take: the share id (a calendar or file shared with
   * the user), the calendar's id (one they share), the board's list id, the
   * shared mailbox's id, the shared file's id.
   */
  id: string;
  /** '' for an unnamed default calendar. */
  name: string;
  owner?: string;
  level?: ShareLevel | null;
  raw_level?: string;
  people?: SharingItemPerson[];
  people_count: number;
  created_at?: number;
  /** False while its owner is disabled or being deleted. */
  available: boolean;
  /** A shared mailbox's folder (`shared/<login>`); a Files item's kind. */
  place?: string;
}

export interface SharingOverview {
  with_me: SharingItem[];
  by_me: SharingItem[];
  links: LinkEntry[];
  files_sharing: boolean;
  public_links: boolean;
  /** Mail on another server: no calendars or Files to share. */
  custom_server: boolean;
}

/** Everything shared with the user and by them (Settings → Sharing). */
export function useSharingOverview(enabled = true) {
  return useQuery({
    queryKey: sharingKeys.overview(),
    queryFn: ({ signal }) => apiGet<SharingOverview>("/sharing", signal),
    enabled,
  });
}
