import type { DoNotDisturb } from "@/hooks/useNotificationPreferences";

/** Where quiet hours were kept in each browser before they moved to the server. */
export const LOCAL_QUIET_HOURS_KEY = "rav-quiet-hours";

/** "HH:MM" as minutes after midnight, or null. */
function minutes(hhmm: string): number | null {
  const m = /^(\d\d):(\d\d)$/.exec(hhmm);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/**
 * Whether Do not disturb holds now, in this browser's time (the page's own
 * notifications; the server holds pushes in the calendar's zone). A window
 * that starts later than it ends runs overnight; one that starts where it
 * ends is empty.
 */
export function isQuietNow(dnd: DoNotDisturb | undefined, now: Date = new Date()): boolean {
  if (isMutedForAWhile(dnd, now)) return true;
  if (!dnd?.on) return false;
  const [start, end] = [minutes(dnd.start), minutes(dnd.end)];
  if (start === null || end === null || start === end) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  return start > end ? m >= start || m < end : m >= start && m < end;
}

/** Whether everything is muted for a while now ("Mute everything for a while"). */
export function isMutedForAWhile(dnd: DoNotDisturb | undefined, now: Date = new Date()): boolean {
  return typeof dnd?.until === "number" && dnd.until > now.getTime();
}

/** Whether the window runs overnight (starts later than it ends). */
export function isOvernight(dnd: Pick<DoNotDisturb, "start" | "end">): boolean {
  return dnd.start > dnd.end;
}

/**
 * Quiet hours this browser kept before they moved to the server, when they
 * were on: `{start, end}` to send once, else null. Off or unreadable ones are
 * dropped at once (they never applied anywhere else).
 */
export function localQuietHours(): { start: string; end: string } | null {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LOCAL_QUIET_HOURS_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as { enabled?: unknown; start?: unknown; end?: unknown };
    const start = typeof v.start === "string" && minutes(v.start) !== null ? v.start : "22:00";
    const end = typeof v.end === "string" && minutes(v.end) !== null ? v.end : "08:00";
    if (v.enabled === true) return { start, end };
  } catch {
    // Unreadable: nothing to bring over.
  }
  forgetLocalQuietHours();
  return null;
}

export function forgetLocalQuietHours(): void {
  try {
    localStorage.removeItem(LOCAL_QUIET_HOURS_KEY);
  } catch {
    // Nothing kept.
  }
}

/** This browser's time zone, sent with Do not disturb for a calendar without one. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
