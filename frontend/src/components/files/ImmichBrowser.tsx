"use client";

/*
 * Browsing Immich (#189), shared by the Files place (ImmichView) and the
 * pickers (ImmichPicker: Attach from Files, Insert pictures, chat): the
 * Timeline and Albums tabs, a month to jump to, a time span, and the
 * photos under their months. All filters go into one request
 * with the words of the search (smart search where the server has it). The
 * caller draws the photos and the albums.
 */

import { ArrowLeft, CalendarRange, Loader2 } from "lucide-react";
import { Popover } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { Chip } from "@/components/ui/Chip";
import { useImmichAlbums, useImmichAssets, useImmichTimeline } from "@/hooks/useImmich";
import { errorMessage } from "@/lib/apiErrors";
import { formatDate, formatNumber } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import {
  dayToSeconds,
  groupByMonth,
  jumpTo,
  jumpedMonth,
  monthCountsExact,
  monthLabel,
  monthsByYear,
  secondsToDay,
  type ImmichFilter,
  type MonthGroup,
} from "@/lib/immichBrowse";
import { cn } from "@/lib/utils";
import type { ImmichAccountView, ImmichAlbum, ImmichAsset } from "@/types/files";

const SELECT = "h-8 min-w-0 rounded-md border border-border bg-background px-2 text-sm";
const BUTTON = "inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2 text-sm hover:bg-accent disabled:opacity-50";
const POPOVER = "z-[70] rounded-lg border border-border bg-background p-2 shadow-lg";

function DatesFilter({ filter, onChange }: { filter: ImmichFilter; onChange: (f: ImmichFilter) => void }) {
  const t = useTranslations("files.immich");
  const set = filter.after != null || filter.before != null;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className={cn(BUTTON, set && "border-primary text-primary")} aria-label={t("dates")} title={t("dates")} data-testid="immich-dates-button">
          <CalendarRange className="size-4" aria-hidden />
          <span className="hidden sm:inline">{t("dates")}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className={cn(POPOVER, "w-64 space-y-2")} aria-label={t("dates")}>
          <label className="flex items-center justify-between gap-2 text-sm">
            {t("from")}
            <input
              type="date"
              value={secondsToDay(filter.after, false)}
              onChange={(e) => onChange({ ...filter, after: dayToSeconds(e.target.value, false) })}
              className="h-8 rounded-md border border-border bg-background px-2 text-sm"
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-sm">
            {t("to")}
            <input
              type="date"
              value={secondsToDay(filter.before, true)}
              onChange={(e) => onChange({ ...filter, before: dayToSeconds(e.target.value, true) })}
              className="h-8 rounded-md border border-border bg-background px-2 text-sm"
            />
          </label>
          {set && (
            <button type="button" onClick={() => onChange({ ...filter, after: undefined, before: undefined })} className="rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
              {t("clearDates")}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** What the filters say in words, as chips to take off one by one. */
function FilterChips({ filter, onChange }: { filter: ImmichFilter; onChange: (f: ImmichFilter) => void }) {
  const t = useTranslations("files.immich");
  const jumped = jumpedMonth(filter);
  const span =
    filter.before != null && filter.after == null && jumped
      ? t("upTo", { date: monthLabel(jumped) })
      : filter.after != null && filter.before != null
        ? t("between", { from: formatDate(filter.after * 1000), to: formatDate((filter.before - 1) * 1000) })
        : filter.after != null
          ? t("fromDate", { date: formatDate(filter.after * 1000) })
          : filter.before != null
            ? t("toDate", { date: formatDate((filter.before - 1) * 1000) })
            : null;
  if (!span) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="immich-filter-chips">
      {span && (
        <Chip onRemove={() => onChange({ ...filter, after: undefined, before: undefined })} removeLabel={t("removeFilter", { name: span })}>
          {span}
        </Chip>
      )}
      <button type="button" onClick={() => onChange({ ...filter, after: undefined, before: undefined })} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
        {t("clearFilters")}
      </button>
    </div>
  );
}

function JumpToMonth({ filter, onChange }: { filter: ImmichFilter; onChange: (f: ImmichFilter) => void }) {
  const t = useTranslations("files.immich");
  const months = useImmichTimeline(filter);
  const years = useMemo(() => monthsByYear(months.data?.months ?? []), [months.data]);
  const exact = monthCountsExact({ ...filter, before: undefined, after: undefined });
  const current = jumpedMonth(filter);
  if (!years.length && !current) return null;
  return (
    <select
      aria-label={t("jumpTo")}
      title={t("jumpTo")}
      value={current}
      onChange={(e) => onChange(e.target.value ? jumpTo(filter, e.target.value) : { ...filter, before: undefined })}
      className={cn(SELECT, "max-w-44")}
      data-testid="immich-jump"
    >
      <option value="">{t("newest")}</option>
      {current && !years.some((y) => y.months.some((m) => m.month === current)) && <option value={current}>{monthLabel(current)}</option>}
      {years.map((y) => (
        <optgroup key={y.year} label={y.year}>
          {y.months.map((m) => (
            <option key={m.month} value={m.month}>
              {exact ? `${monthLabel(m.month)} · ${formatNumber(m.count)}` : monthLabel(m.month)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/**
 * Immich's photos to browse: the Timeline and Albums tabs, the filters, and
 * the photos as the caller draws them (`renderGroups`: under their months,
 * newest first; one group without a month for smart search), or the albums
 * (`renderAlbums`). `q`: the words searched. `imagesOnly`: pictures only,
 * no type choice. `search`: a search box above the filters.
 */
export function ImmichBrowser({
  view,
  q,
  imagesOnly = false,
  variant,
  search,
  status,
  limit = 100,
  renderGroups,
  renderAlbums,
}: {
  view: ImmichAccountView;
  q: string;
  imagesOnly?: boolean;
  variant: "place" | "picker";
  search?: ReactNode;
  /** Shown at the end of the filter row (the place's notes). */
  status?: ReactNode;
  limit?: number;
  renderGroups: (groups: MonthGroup[], items: ImmichAsset[], label: string) => ReactNode;
  /** Without: no Albums tab. */
  renderAlbums?: (albums: ImmichAlbum[], open: (a: ImmichAlbum) => void) => ReactNode;
}) {
  const t = useTranslations("files.immich");
  const tf = useTranslations("files");
  const [tab, setTab] = useState<"timeline" | "albums">("timeline");
  const [album, setAlbum] = useState<ImmichAlbum | null>(null);
  const [type, setType] = useState<"" | "image" | "video">("");
  const [narrow, setNarrow] = useState<ImmichFilter>({});
  const canAlbums = !!view.can_albums && !!renderAlbums;
  const filter: ImmichFilter = useMemo(
    () => ({
      q: q || undefined,
      album: album?.id,
      type: imagesOnly ? "image" : type || undefined,
      after: narrow.after,
      before: narrow.before,
    }),
    [q, album, type, imagesOnly, narrow],
  );
  const showAlbums = tab === "albums" && !album && !q;
  const assets = useImmichAssets(filter, !showAlbums, limit);
  const albums = useImmichAlbums(canAlbums && tab === "albums");
  const items = useMemo(() => (assets.data?.pages ?? []).flatMap((p) => p.items), [assets.data]);
  const smart = assets.data?.pages[0]?.smart ?? false;
  const groups = useMemo(() => groupByMonth(items, !smart), [items, smart]);
  const setFilter = (f: ImmichFilter) => setNarrow({ after: f.after, before: f.before });

  const spinner = (
    <div className="flex justify-center p-6">
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
    </div>
  );
  const note = (text: string) => <p className="p-6 text-center text-sm text-muted-foreground">{text}</p>;
  const filtered = !!(q || narrow.after != null || narrow.before != null);

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", variant === "picker" && "gap-2")} data-testid="immich-browser">
      {search}
      <div className={cn("flex flex-col gap-2", variant === "place" && "border-b border-border px-3 py-2")}>
        <div className="flex flex-wrap items-center gap-2">
          {album ? (
            <button type="button" onClick={() => setAlbum(null)} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-sm hover:bg-accent">
              <ArrowLeft className="size-4" aria-hidden />
              <span className="max-w-60 truncate font-medium">{album.name || t("untitled")}</span>
            </button>
          ) : (
            <div role="group" aria-label={t("showAs")} className="flex rounded-md border border-border">
              <button type="button" aria-pressed={tab === "timeline"} onClick={() => setTab("timeline")} className={cn("rounded-l-md px-2.5 py-1 text-xs", tab === "timeline" && "bg-accent font-medium", !canAlbums && "rounded-r-md")}>
                {t("timeline")}
              </button>
              {canAlbums && (
                <button type="button" aria-pressed={tab === "albums"} onClick={() => setTab("albums")} className={cn("rounded-r-md px-2.5 py-1 text-xs", tab === "albums" && "bg-accent font-medium")}>
                  {t("albums")}
                </button>
              )}
            </div>
          )}
          {!showAlbums && (
            <>
              {!imagesOnly && (
                <select aria-label={t("type")} value={type} onChange={(e) => setType(e.target.value as "" | "image" | "video")} className={SELECT}>
                  <option value="">{t("allTypes")}</option>
                  <option value="image">{t("onlyPhotos")}</option>
                  <option value="video">{t("onlyVideos")}</option>
                </select>
              )}
              <JumpToMonth filter={filter} onChange={setFilter} />
              <DatesFilter filter={filter} onChange={setFilter} />
            </>
          )}
          {q && !showAlbums && <span className="text-xs text-muted-foreground">{smart ? t("smartSearch") : t("nameSearch")}</span>}
          {status}
        </div>
        {!showAlbums && <FilterChips filter={filter} onChange={setFilter} />}
      </div>
      <div className={cn("min-h-0 flex-1 overflow-y-auto", variant === "picker" && "min-h-48 rounded-md border border-border p-2")} data-testid="immich-scroll">
        {showAlbums
          ? albums.isLoading
            ? spinner
            : albums.isError
              ? note(errorMessage(albums.error))
              : (albums.data?.items.length ?? 0) === 0
                ? note(t("noAlbums"))
                : renderAlbums?.(albums.data!.items, (a) => setAlbum(a))
          : assets.isLoading
            ? spinner
            : assets.isError
              ? note(errorMessage(assets.error))
              : items.length === 0
                ? note(filtered ? tf("noResults") : t("empty"))
                : renderGroups(groups, items, album?.name || t("timeline"))}
        {!showAlbums && assets.hasNextPage && (
          <div className="flex justify-center p-3">
            <button
              type="button"
              onClick={() => void assets.fetchNextPage()}
              disabled={assets.isFetchingNextPage}
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1 text-sm hover:bg-accent disabled:opacity-60"
            >
              {assets.isFetchingNextPage && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {tf("loadMore")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A month's heading over its photos ("May 2024"); none for smart search's one group. */
export function MonthHeading({ month }: { month: string }) {
  if (!month) return null;
  return (
    <h3 className="text-sm font-semibold" data-testid="immich-month">
      {monthLabel(month)}
    </h3>
  );
}
