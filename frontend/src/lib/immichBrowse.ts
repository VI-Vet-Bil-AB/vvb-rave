/*
 * Browsing Immich (#189): the pure parts shared by the Files place and the
 * pickers. Filters into the request (people, a time span, words, an album
 * and the type, all at once), photos grouped under their month, and the
 * month or the dates to start from.
 */

import { appLocale } from "@/lib/dateLocale";
import { capitalizeFirst } from "@/lib/i18n/format";
import type { ImmichAsset, ImmichMonth } from "@/types/files";

/** What Immich lists: words (smart search), one album, people, a time span, pictures or videos. */
export interface ImmichFilter {
  q?: string;
  album?: string;
  type?: "image" | "video";
  /** People's ids: photos with all of them. */
  people?: string[];
  /** Taken at or after, seconds. */
  after?: number;
  /** Taken before, seconds. */
  before?: number;
}

/** People in one search at most (as the server allows). */
export const MAX_PEOPLE = 10;

/** The query of `GET /files/sources/immich/assets` for a filter, a page size and where the last page ended. */
export function immichAssetParams(filter: ImmichFilter, limit: number, next?: string): URLSearchParams {
  const p = new URLSearchParams({ limit: String(limit) });
  const q = filter.q?.trim();
  if (q) p.set("q", q);
  if (filter.album) p.set("album", filter.album);
  if (filter.type) p.set("type", filter.type);
  const people = [...new Set(filter.people ?? [])].slice(0, MAX_PEOPLE);
  if (people.length) p.set("people", people.join(","));
  if (filter.after != null && Number.isFinite(filter.after)) p.set("after", String(Math.floor(filter.after)));
  if (filter.before != null && Number.isFinite(filter.before)) p.set("before", String(Math.floor(filter.before)));
  if (next) p.set("next", next);
  return p;
}

/** The query of `GET /files/sources/immich/timeline`: its months follow one album and one person (Immich's buckets take no more). */
export function immichTimelineParams(filter: Pick<ImmichFilter, "album" | "people">): URLSearchParams {
  const p = new URLSearchParams();
  if (filter.album) p.set("album", filter.album);
  if (filter.people?.length === 1) p.set("person", filter.people[0]);
  return p;
}

/** Whether the months' counts match what is listed (no words, type, more people or dates that Immich's buckets cannot follow). */
export function monthCountsExact(filter: ImmichFilter): boolean {
  return !filter.q?.trim() && !filter.type && (filter.people?.length ?? 0) <= 1 && filter.after == null && filter.before == null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The month (`2024-05`, local time) a time in seconds is in. */
export function monthOf(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/** A month's first moment and the next month's (local time), seconds: `after` and `before` for it. */
export function monthSpan(month: string): { after: number; before: number } {
  const [y, m] = month.split("-").map(Number);
  return { after: new Date(y, m - 1, 1).getTime() / 1000, before: new Date(y, m, 1).getTime() / 1000 };
}

/** "May 2024" / "maj 2024", in the language shown. */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return capitalizeFirst(new Date(y, m - 1, 1).toLocaleDateString(appLocale(), { month: "long", year: "numeric" }));
}

/** A run of photos under one month's heading. */
export interface MonthGroup {
  month: string;
  items: ImmichAsset[];
}

/**
 * Photos under their months, in the order listed (newest first): a heading
 * where the month changes. Smart search lists by likeness, not time: one
 * group without a month then.
 */
export function groupByMonth(items: ImmichAsset[], byTime = true): MonthGroup[] {
  if (!byTime) return items.length ? [{ month: "", items }] : [];
  const out: MonthGroup[] = [];
  for (const a of items) {
    const month = monthOf(a.date);
    const last = out[out.length - 1];
    if (last && last.month === month) last.items.push(a);
    else out.push({ month, items: [a] });
  }
  return out;
}

/** The months to jump to, by year (newest first), each year's months newest first. */
export function monthsByYear(months: ImmichMonth[]): { year: string; months: ImmichMonth[] }[] {
  const out: { year: string; months: ImmichMonth[] }[] = [];
  for (const m of [...months].sort((a, b) => b.month.localeCompare(a.month))) {
    const year = m.month.slice(0, 4);
    const last = out[out.length - 1];
    if (last && last.year === year) last.months.push(m);
    else out.push({ year, months: [m] });
  }
  return out;
}

/** Jumping to a month: photos from its end back in time (the earlier start kept when it is before the month). */
export function jumpTo(filter: ImmichFilter, month: string): ImmichFilter {
  const { after, before } = monthSpan(month);
  return { ...filter, before, after: filter.after != null && filter.after < after ? filter.after : undefined };
}

/** The month a filter starts from (`before` at a month's start), for the jump list; "" otherwise. */
export function jumpedMonth(filter: ImmichFilter): string {
  if (filter.before == null) return "";
  const d = new Date(filter.before * 1000);
  if (d.getDate() !== 1 || d.getHours() !== 0 || d.getMinutes() !== 0 || d.getSeconds() !== 0) return "";
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${pad(prev.getMonth() + 1)}`;
}

/** A date field's value (`2024-05-03`) as the start of that day (`from`) or of the next one (`to`), seconds; undefined when empty or not a date. */
export function dayToSeconds(value: string, end: boolean): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (end ? 1 : 0));
  return Number.isNaN(d.getTime()) ? undefined : d.getTime() / 1000;
}

/** A time in seconds as a date field's value: the day it is in (`from`), or the day before it (`to`, whose `before` is the next day's start). */
export function secondsToDay(seconds: number | undefined, end: boolean): string {
  if (seconds == null) return "";
  const d = new Date(seconds * 1000);
  if (end) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
