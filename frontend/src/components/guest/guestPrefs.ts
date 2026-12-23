"use client";

import { useState } from "react";
import type { GuestSort } from "@/types/guestShare";

/**
 * A person outside Rave's list choices (list or grid, sort), kept in this
 * browser per address: they have no account settings on the server.
 */
export interface GuestViewPrefs {
  view: "list" | "grid";
  sort: GuestSort;
  order: "asc" | "desc";
}

export const DEFAULT_GUEST_PREFS: GuestViewPrefs = { view: "list", sort: "name", order: "asc" };

const SORTS: GuestSort[] = ["name", "modified", "size", "type", "date"];

export function prefsStorageKey(who: string): string {
  return `rav-guest-view:${who.toLowerCase()}`;
}

export function readGuestPrefs(who: string): GuestViewPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(prefsStorageKey(who)) ?? "{}") as Partial<GuestViewPrefs>;
    return {
      view: raw.view === "grid" ? "grid" : "list",
      sort: raw.sort && SORTS.includes(raw.sort) ? raw.sort : "name",
      order: raw.order === "desc" ? "desc" : "asc",
    };
  } catch {
    return DEFAULT_GUEST_PREFS;
  }
}

export function useGuestViewPrefs(who: string): [GuestViewPrefs, (p: GuestViewPrefs) => void] {
  const [prefs, setState] = useState<GuestViewPrefs>(() => (typeof window === "undefined" ? DEFAULT_GUEST_PREFS : readGuestPrefs(who)));
  const set = (p: GuestViewPrefs) => {
    setState(p);
    try {
      localStorage.setItem(prefsStorageKey(who), JSON.stringify(p));
    } catch {
      // Not remembered in this browser.
    }
  };
  return [prefs, set];
}
