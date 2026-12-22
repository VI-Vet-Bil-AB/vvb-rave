/**
 * One vocabulary for sharing (#194): what someone may do with a shared
 * calendar, board, Files item or shared mailbox, named the same everywhere
 * (sharing.levels.* in the messages). Each kind keeps its stored values
 * (calendar `freebusy | read | write`, board `viewer | member | manager |
 * owner`, mailbox `read | send`, Files read-only); they are mapped here, as
 * the server does in `backend/src/sharing/mod.rs`.
 */

export type ShareKind = "calendar" | "board" | "files" | "mailbox";

/** The common levels, lowest first. */
export type ShareLevel = "busy" | "view" | "edit" | "manage" | "owner";

const ORDER: readonly ShareLevel[] = ["busy", "view", "edit", "manage", "owner"];

/** Each kind's levels, lowest first, with their stored values. */
const LEVELS: Record<ShareKind, readonly (readonly [ShareLevel, string])[]> = {
  calendar: [
    ["busy", "freebusy"],
    ["view", "read"],
    ["edit", "write"],
  ],
  board: [
    ["view", "viewer"],
    ["edit", "member"],
    ["manage", "manager"],
    ["owner", "owner"],
  ],
  // Read-only shares: one level.
  files: [["view", "read"]],
  // Edit includes sending as the mailbox (and flagging, filing, deleting).
  mailbox: [
    ["view", "read"],
    ["edit", "send"],
  ],
};

/** The levels a kind has, lowest first (a level it lacks is never offered). */
export function levelsFor(kind: ShareKind): ShareLevel[] {
  return LEVELS[kind].map(([l]) => l);
}

/** The common level of a kind's stored value, or null for one it does not have. */
export function commonLevel(kind: ShareKind, raw: string | null | undefined): ShareLevel | null {
  return LEVELS[kind].find(([, r]) => r === raw)?.[0] ?? null;
}

/** The kind's stored value for a level, or null where it has no such level. */
export function rawLevel(kind: ShareKind, level: ShareLevel): string | null {
  return LEVELS[kind].find(([l]) => l === level)?.[1] ?? null;
}

/** Whether `a` allows at least what `b` does. */
export function atLeast(a: ShareLevel, b: ShareLevel): boolean {
  return ORDER.indexOf(a) >= ORDER.indexOf(b);
}

/** Whether a level has a description line for the kind (sharing.hints.<kind>.<level>). */
export function hasHint(kind: ShareKind, level: ShareLevel): boolean {
  return levelsFor(kind).includes(level);
}

/** Where the overview of everything shared is: Settings → Sharing. */
export const SHARING_SETTINGS_TAB = "sharing";
