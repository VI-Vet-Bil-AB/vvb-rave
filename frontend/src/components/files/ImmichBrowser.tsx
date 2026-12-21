"use client";

/*
 * Browsing Immich (#189), shared by the Files place (ImmichView) and the
 * pickers (ImmichPicker: Attach from Files, Insert pictures, chat): the
 * Timeline and Albums tabs, the people filter, a month to jump to, a time
 * span, and the photos under their months. All filters go into one request
 * with the words of the search (smart search where the server has it). The
 * caller draws the photos and the albums.
 */

import { ArrowLeft, CalendarRange, Loader2, UserRound, Users } from "lucide-react";
import { Popover } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { Chip } from "@/components/ui/Chip";
import { immichPersonThumbUrl, useImmichAlbums, useImmichAssets, useImmichPeople, useImmichTimeline } from "@/hooks/useImmich";
import { useThumbnail } from "@/hooks/useThumbnail";
import { errorMessage } from "@/lib/apiErrors";
import { formatDate, formatNumber } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import {
  MAX_PEOPLE,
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
import type { ImmichAccountView, ImmichAlbum, ImmichAsset, ImmichPerson } from "@/types/files";
import { DateTimeField } from "@/components/shared/DateTimeField";

const SELECT = "h-8 min-w-0 rounded-md border border-border bg-background px-2 text-sm";
const BUTTON = "inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2 text-sm hover:bg-accent disabled:opacity-50";
const POPOVER = "z-[70] rounded-lg border border-border bg-background p-2 shadow-lg";

/** A person's face, fetched once it is near the screen. */
function Face({ person, className }: { person: ImmichPerson; className?: string }) {
  const { target, url, onError } = useThumbnail(immichPersonThumbUrl(person));
  return (
    <span ref={target} className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted", className ?? "size-7")}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- served by the API, not a static asset
        <img src={url} alt="" decoding="async" draggable={false} onError={onError} className="size-full object-cover" />
      ) : (
        <UserRound className="size-4 text-muted-foreground" aria-hidden />
      )}
    </span>
  );
}

/** People shown in the list at most (the rest by typing a name). */
const PEOPLE_SHOWN = 200;

function PeopleFilter({ people, onChange, allowed }: { people: string[]; onChange: (ids: string[]) => void; allowed: boolean }) {
  const t = useTranslations("files.immich");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const list = useImmichPeople(allowed && open);
  const all = list.data?.items ?? [];
  const needle = text.trim().toLocaleLowerCase();
  const shown = (needle ? all.filter((p) => p.name.toLocaleLowerCase().includes(needle)) : all).slice(0, PEOPLE_SHOWN);
  const toggle = (id: string) => onChange(people.includes(id) ? people.filter((x) => x !== id) : [...people, id].slice(0, MAX_PEOPLE));
  const label = people.length ? t("peopleCount", { count: people.length }) : t("people");
  if (!allowed) {
    return (
      <button type="button" disabled className={BUTTON} title={t("peopleNeedPermission")} aria-label={`${t("people")}: ${t("peopleNeedPermission")}`}>
        <Users className="size-4" aria-hidden />
        {t("people")}
      </button>
    );
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className={cn(BUTTON, people.length > 0 && "border-primary text-primary")} data-testid="immich-people-button">
          <Users className="size-4" aria-hidden />
          {label}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className={cn(POPOVER, "flex max-h-[60vh] w-72 flex-col gap-2")} aria-label={t("people")}>
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("peopleSearch")}
            aria-label={t("peopleSearch")}
            className="h-8 rounded-md border border-border bg-transparent px-2 text-sm outline-none"
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.isLoading ? (
              <div className="flex justify-center p-3">
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              </div>
            ) : list.isError ? (
              <p className="p-2 text-sm text-muted-foreground">{errorMessage(list.error)}</p>
            ) : shown.length === 0 ? (
              <p className="p-2 text-sm text-muted-foreground">{t("noPeople")}</p>
            ) : (
              <ul className="space-y-0.5">
                {shown.map((p) => {
                  const on = people.includes(p.id);
                  const full = !on && people.length >= MAX_PEOPLE;
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        disabled={full}
                        title={full ? t("peopleMax", { count: MAX_PEOPLE }) : undefined}
                        onClick={() => toggle(p.id)}
                        className={cn("flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-accent disabled:opacity-50", on && "bg-accent font-medium")}
                      >
                        <Face person={p} />
                        <span className={cn("min-w-0 flex-1 truncate", !p.name && "italic text-muted-foreground")}>{p.name || t("unnamedPerson")}</span>
                        <input type="checkbox" tabIndex={-1} readOnly checked={on} aria-hidden className="pointer-events-none" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {people.length > 0 && (
            <button type="button" onClick={() => onChange([])} className="self-start rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
              {t("clearPeople")}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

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
            <DateTimeField
              dateOnly
              ariaLabel={t("from")}
              value={secondsToDay(filter.after, false)}
              onChange={(v) => onChange({ ...filter, after: dayToSeconds(v, false) })}
              className="h-8 w-36 text-sm"
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-sm">
            {t("to")}
            <DateTimeField
              dateOnly
              ariaLabel={t("to")}
              value={secondsToDay(filter.before, true)}
              onChange={(v) => onChange({ ...filter, before: dayToSeconds(v, true) })}
              className="h-8 w-36 text-sm"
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
function FilterChips({ filter, onChange, names }: { filter: ImmichFilter; onChange: (f: ImmichFilter) => void; names: Map<string, string> }) {
  const t = useTranslations("files.immich");
  const people = filter.people ?? [];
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
  if (!people.length && !span) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="immich-filter-chips">
      {people.map((id) => {
        const name = names.get(id) || t("unnamedPerson");
        return (
          <Chip key={id} onRemove={() => onChange({ ...filter, people: people.filter((x) => x !== id) })} removeLabel={t("removeFilter", { name })}>
            {name}
          </Chip>
        );
      })}
      {span && (
        <Chip onRemove={() => onChange({ ...filter, after: undefined, before: undefined })} removeLabel={t("removeFilter", { name: span })}>
          {span}
        </Chip>
      )}
      <button type="button" onClick={() => onChange({ ...filter, people: [], after: undefined, before: undefined })} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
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
  const canPeople = !!view.can_people;
  const canAlbums = !!view.can_albums && !!renderAlbums;
  const filter: ImmichFilter = useMemo(
    () => ({
      q: q || undefined,
      album: album?.id,
      type: imagesOnly ? "image" : type || undefined,
      people: canPeople && narrow.people?.length ? narrow.people : undefined,
      after: narrow.after,
      before: narrow.before,
    }),
    [q, album, type, imagesOnly, narrow, canPeople],
  );
  const showAlbums = tab === "albums" && !album && !q;
  const assets = useImmichAssets(filter, !showAlbums, limit);
  const albums = useImmichAlbums(canAlbums && tab === "albums");
  const people = useImmichPeople(canPeople && !!narrow.people?.length);
  const names = useMemo(() => new Map((people.data?.items ?? []).map((p) => [p.id, p.name])), [people.data]);
  const items = useMemo(() => (assets.data?.pages ?? []).flatMap((p) => p.items), [assets.data]);
  const smart = assets.data?.pages[0]?.smart ?? false;
  const groups = useMemo(() => groupByMonth(items, !smart), [items, smart]);
  const setFilter = (f: ImmichFilter) => setNarrow({ people: f.people, after: f.after, before: f.before });

  const spinner = (
    <div className="flex justify-center p-6">
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
    </div>
  );
  const note = (text: string) => <p className="p-6 text-center text-sm text-muted-foreground">{text}</p>;
  const filtered = !!(q || narrow.people?.length || narrow.after != null || narrow.before != null);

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
              <PeopleFilter people={filter.people ?? []} onChange={(ids) => setFilter({ ...filter, people: ids })} allowed={canPeople} />
              <JumpToMonth filter={filter} onChange={setFilter} />
              <DatesFilter filter={filter} onChange={setFilter} />
            </>
          )}
          {q && !showAlbums && <span className="text-xs text-muted-foreground">{smart ? t("smartSearch") : t("nameSearch")}</span>}
          {status}
        </div>
        {!showAlbums && <FilterChips filter={filter} onChange={setFilter} names={names} />}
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
