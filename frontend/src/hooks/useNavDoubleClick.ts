"use client";

import { useCallback, useRef } from "react";

/** Clicks on the same nav icon closer together than this count as one (a double-click). */
export const NAV_DOUBLE_CLICK_MS = 400;

/**
 * The Mail, Chat and Tasks icons (rail and bottom bar, issue #164): a click
 * that follows the previous click on the same icon within NAV_DOUBLE_CLICK_MS
 * is the rest of a double-click and does nothing, so a double-click acts as
 * one click. It never opens the next unread, nor switches the view back.
 * Returns true for such a click; every click (ignored ones too) restarts the wait.
 */
export function useNavDoubleClick(): (icon: string) => boolean {
  const last = useRef<{ icon: string; at: number } | null>(null);
  return useCallback((icon: string) => {
    const now = Date.now();
    const prev = last.current;
    last.current = { icon, at: now };
    return prev !== null && prev.icon === icon && now - prev.at < NAV_DOUBLE_CLICK_MS;
  }, []);
}
