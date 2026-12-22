import type { ReactNode } from "react";
import { calendarOn } from "@/hooks/useGoogleCalendars";
import type { CalDavAccount } from "@/hooks/useCalDavAccounts";
import { needsAttention, type RowTone } from "./CardShell";
import type { ConnectedAccount } from "./model";

/** What an account brings, as the list's filter names it. */
export type AccountKind = "mail" | "calendar" | "contacts" | "chat" | "photos";

/** The filter's kinds, in its order. */
export const ACCOUNT_KINDS: AccountKind[] = ["mail", "calendar", "contacts", "chat", "photos"];

/** One row in the list of accounts: how it is doing, what it brings, the row itself. */
export interface AccountRow {
  key: string;
  tone: RowTone;
  kinds: AccountKind[];
  node: ReactNode;
}

/** A connected (mail and Google) account's kinds: mail when it fetches or sends, its calendar, its contacts (tasks count as calendar). */
export function connectedKinds(a: ConnectedAccount): AccountKind[] {
  const kinds: AccountKind[] = [];
  if (a.mail || a.identities.length > 0) kinds.push("mail");
  if (a.calendar?.tasks?.enabled || calendarOn(a.calendar)) kinds.push("calendar");
  if (a.calendar?.contacts?.enabled) kinds.push("contacts");
  return kinds;
}

/** A calendar & contacts (CalDAV/CardDAV) account's kinds (tasks count as calendar). */
export function caldavKinds(a: CalDavAccount): AccountKind[] {
  const kinds: AccountKind[] = [];
  if (a.calendars_enabled || a.tasks?.enabled) kinds.push("calendar");
  if (a.contacts?.enabled) kinds.push("contacts");
  return kinds;
}

/** Rows that need the user first (red before yellow), the rest as listed. */
export function sortRows(rows: AccountRow[]): AccountRow[] {
  const rank = (r: AccountRow) => (r.tone === "broken" ? 0 : needsAttention(r.tone) ? 1 : 2);
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map(({ r }) => r);
}
