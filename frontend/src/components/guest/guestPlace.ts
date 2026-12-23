"use client";

import { useEffect, useState } from "react";
import type { SharedWithMeEntry } from "@/types/files";

/**
 * Where a person outside Rave is on their page, in the address
 * (`/guest?share=…&folder=…`): a reload or a link keeps it, and the
 * browser's Back goes back. Without it: *Shared with you*.
 */
export interface GuestPlace {
  share: string;
  folder: number | null;
}

export function placeFromSearch(search: string): GuestPlace | null {
  const p = new URLSearchParams(search);
  const share = p.get("share");
  if (!share) return null;
  const raw = p.get("folder");
  const folder = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
  return { share, folder };
}

export function searchOf(place: GuestPlace | null): string {
  if (!place) return "";
  const p = new URLSearchParams({ share: place.share });
  if (place.folder !== null) p.set("folder", String(place.folder));
  return `?${p}`;
}

/**
 * The share to open on arriving without a place: the only one, when it is a
 * folder (with several, or one shared file, *Shared with you* shows).
 */
export function landingShare(items: SharedWithMeEntry[]): string | null {
  return items.length === 1 && items[0].item.kind === "folder" ? items[0].id : null;
}

export function useGuestPlace(): [GuestPlace | null, (p: GuestPlace | null, replace?: boolean) => void, boolean] {
  const [place, setPlace] = useState<GuestPlace | null>(() => (typeof window === "undefined" ? null : placeFromSearch(window.location.search)));
  // Arrived without a place in the address (the page's own entry).
  const [arrivedBare] = useState(() => typeof window !== "undefined" && placeFromSearch(window.location.search) === null);
  useEffect(() => {
    const onPop = () => setPlace(placeFromSearch(window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = (p: GuestPlace | null, replace = false) => {
    setPlace(p);
    const url = `${window.location.pathname}${searchOf(p)}`;
    if (replace) window.history.replaceState(window.history.state, "", url);
    else window.history.pushState(window.history.state, "", url);
  };
  return [place, go, arrivedBare];
}
