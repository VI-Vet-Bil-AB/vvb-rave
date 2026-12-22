import type { ReactNode } from "react";
import { calendarOn } from "@/hooks/useGoogleCalendars";
import type { CalDavAccount } from "@/hooks/useCalDavAccounts";
import { needsAttention, type RowTone } from "./CardShell";
import type { ConnectedAccount } from "./model";

/** What an account brings, as the list's filter names it; "sending": an outgoing (SMTP) server addresses send through. */
export type AccountKind = "mail" | "sending" | "calendar" | "contacts" | "chat" | "photos";

/** The filter's kinds, in its order. */
export const ACCOUNT_KINDS: AccountKind[] = ["mail", "sending", "calendar", "contacts", "chat", "photos"];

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

/** What the list shows: everything, the rows that need you, or one kind. */
export type AccountsShow = "all" | "attention" | AccountKind;

/** The list's filter in the page's query (`show=chat`; nothing for all), so links and the URL keep it. */
export function accountsQuery(show: AccountsShow): string {
  return show === "all" ? "" : new URLSearchParams({ show }).toString();
}

/** The filter a query asks for ("all" when none or unknown). */
export function showOfQuery(query: string): AccountsShow {
  const show = new URLSearchParams(query).get("show");
  return show === "attention" || ACCOUNT_KINDS.includes(show as AccountKind) ? (show as AccountsShow) : "all";
}

/** The rows a filter shows (a row with several kinds under each of them). */
export function filterRows(rows: AccountRow[], show: AccountsShow): AccountRow[] {
  if (show === "all") return rows;
  if (show === "attention") return rows.filter((r) => needsAttention(r.tone));
  return rows.filter((r) => r.kinds.includes(show));
}

/**
 * The filter's choices for these rows: Needs attention first when any, All,
 * then only the kinds present; and the one in effect (what was asked, or All
 * when it would show nothing).
 */
export function filterChoices(rows: AccountRow[], asked: AccountsShow): { choices: AccountsShow[]; attention: number; show: AccountsShow } {
  const attention = rows.filter((r) => needsAttention(r.tone)).length;
  const kinds = ACCOUNT_KINDS.filter((k) => rows.some((r) => r.kinds.includes(k)));
  const choices: AccountsShow[] = [...(attention > 0 ? (["attention"] as const) : []), "all", ...kinds];
  return { choices, attention, show: choices.includes(asked) ? asked : "all" };
}
