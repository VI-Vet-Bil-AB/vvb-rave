"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Archive, ArrowDownWideNarrow, ArrowLeft, ArrowUpNarrowWide, Check, ChevronRight, Download, Eye, EyeOff, FolderOpen, Info, LayoutGrid, List, Loader2, Search, SlidersHorizontal, Sparkles, Tag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileTable, type FileAction, type RowMenu } from "@/components/files/FileTable";
import { FileGrid } from "@/components/files/FileGrid";
import { AttachmentPreviewer } from "@/components/mail/ReadingPane/AttachmentPreviewer";
import { sharedContentUrl } from "@/hooks/useFileSharing";
import { useNewInShare, useSetSeen, useShareMarks, useToggleShareTag } from "@/hooks/useExternalPeople";
import {
  checkGuestZip,
  guestPreviewJpgUrl,
  guestPreviewPdfUrl,
  guestThumbUrl,
  guestVideoUrl,
  guestViewUrl,
  guestZipPath,
  guestZipUrl,
  searching,
  useGuestFilters,
  useGuestItems,
  useGuestSearch,
} from "@/hooks/useGuestShare";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useServerCapability } from "@/hooks/usePgp";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import type { FileEntry, SharedEntry, SharedWithMeEntry } from "@/types/files";
import type { MessageTag } from "@/types/generated/MessageTag";
import { EMPTY_SEARCH, type GuestItem, type GuestSearch, type GuestSort } from "@/types/guestShare";
import type { Attachment } from "@/types/message";
import { GuestDetailsPanel } from "./GuestDetailsPanel";
import { useGuestViewPrefs } from "./guestPrefs";

/** A row of theirs as the Files list and grid take it (read-only: no source, no retention). */
export function toFileEntry(r: SharedEntry & Partial<GuestItem>, tags: MessageTag[]): FileEntry {
  const d = r.document;
  return {
    id: r.id,
    parent_id: null,
    name: r.name,
    kind: r.kind,
    file_type: r.file_type,
    size: r.size,
    mime: r.mime,
    created_at: r.created_at ?? r.modified_at,
    modified_at: r.modified_at,
    trashed_at: null,
    etag: r.etag ?? String(r.modified_at),
    version_id: null,
    source: "upload",
    source_message: null,
    source_chat: null,
    tags,
    path: r.path || undefined,
    snippet: r.snippet,
    snippet_highlights: r.snippet_highlights,
    document: d
      ? { date: d.date ?? null, date_auto: false, correspondent_id: null, correspondent: d.correspondent ?? null, type_id: null, doc_type: d.doc_type ?? null, asn: d.asn ?? null }
      : undefined,
  };
}

/** Download by a link: the browser saves it as it arrives. */
function saveLink(url: string, name?: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name ?? "";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

type Caps = { office: boolean; heic: boolean; video: boolean; videoThumbs: boolean };

/**
 * Inside a share, as a person outside Rave sees it: the Files list or grid
 * (sorting, selecting, the ⋯ and right-click menus), the Files preview
 * stepping through the list, search across the whole share with its
 * filters, details with the document fields the share shows, and downloads
 * of a file, a selection or a folder (a zip). Read-only: nothing of the
 * owner's Files changes but the tags the share lets them set.
 */
export function GuestShareView({
  entry,
  folder,
  onFolder,
  onBack,
  backLabel,
  prefsKey,
  startNew,
}: {
  entry: SharedWithMeEntry;
  folder: number | null;
  onFolder: (id: number | null) => void;
  onBack: () => void;
  backLabel: ReactNode;
  /** Whose list and sort choices these are (their address). */
  prefsKey: string;
  /** Open on *New since last visit* (the daily mail's link). */
  startNew?: boolean;
}) {
  const t = useTranslations("guest");
  const tv = useTranslations("guest.view");
  const tf = useTranslations("files");
  const isMobile = useIsMobile();
  const share = entry.id;
  const isFolder = entry.item.kind === "folder";
  const [prefs, setPrefs] = useGuestViewPrefs(prefsKey);
  const [onlyNew, setOnlyNew] = useState(!!startNew && entry.item.kind === "folder");
  const [search, setSearch] = useState<GuestSearch>(EMPTY_SEARCH);
  const [typed, setTyped] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [searchSort, setSearchSort] = useState<{ sort: GuestSort; order: "asc" | "desc" } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<number | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [detailsOf, setDetailsOf] = useState<number | null>(null);
  const [zipping, setZipping] = useState(false);

  const listing = useGuestItems(share, folder, prefs.sort, prefs.order);
  const marks = useShareMarks(share, isFolder ? folder : null);
  const fresh = useNewInShare(share, onlyNew);
  const inSearch = searching(search);
  const found = useGuestSearch(share, search, searchSort?.sort ?? null, searchSort?.order ?? "asc");
  const filters = useGuestFilters(share);
  const setSeen = useSetSeen();
  const toggleTag = useToggleShareTag();
  const caps: Caps = {
    office: useServerCapability("office_preview", false),
    heic: useServerCapability("heic_preview", false),
    video: useServerCapability("video_transcode", false),
    videoThumbs: useServerCapability("video_thumbs", false),
  };

  // Typing searches after a pause.
  useEffect(() => {
    const id = setTimeout(() => setSearch((s) => (s.q === typed ? s : { ...s, q: typed })), 300);
    return () => clearTimeout(id);
  }, [typed]);
  // A new place starts without a selection.
  const place = `${share}:${folder}:${onlyNew}:${inSearch}`;
  const [selectionPlace, setSelectionPlace] = useState(place);
  if (selectionPlace !== place) {
    setSelectionPlace(place);
    setSelected(new Set());
  }

  const allowedTags: MessageTag[] = useMemo(() => (marks.data?.allowed_tags ?? []).map((x) => ({ ...x, keyword: "" })), [marks.data]);
  const rows: (SharedEntry & Partial<GuestItem>)[] = useMemo(
    () => (inSearch ? (found.data?.items ?? []) : onlyNew ? (fresh.data?.items ?? []) : (listing.data?.items ?? [])),
    [inSearch, onlyNew, found.data, fresh.data, listing.data],
  );
  const loading = inSearch ? found.isLoading : onlyNew ? fresh.isLoading : listing.isLoading;
  const items = useMemo(
    () =>
      rows.map((r) => {
        const on = new Set(marks.data?.tags[String(r.id)] ?? []);
        return toFileEntry(
          r,
          allowedTags.filter((x) => on.has(x.id)),
        );
      }),
    [rows, marks.data, allowedTags],
  );
  const newIds = new Set(onlyNew ? rows.map((r) => r.id) : (marks.data?.new ?? []));
  const seenIds = new Set(marks.data?.seen ?? []);
  const fieldsShown = listing.data?.fields ?? filters.data?.fields ?? false;
  const files = items.filter((i) => i.kind === "file");
  const selectedItems = items.filter((i) => selected.has(i.id));
  const markSeen = (ids: number[], seen = true) => {
    if (ids.length > 0) setSeen.mutate({ share, fileIds: ids, seen });
  };

  const open = (item: FileEntry) => {
    if (item.kind === "folder") {
      setSearch(EMPTY_SEARCH);
      setTyped("");
      setOnlyNew(false);
      onFolder(item.id);
    } else setPreview(item.id);
  };

  const download = (item: FileEntry) => {
    saveLink(sharedContentUrl(share, item.id), item.name);
    if (newIds.has(item.id)) markSeen([item.id]);
  };

  /** A zip of these items (or a folder): asked first, so a refusal is said here, then saved. */
  const downloadZip = async (pick: { files: number[] } | { folder: number | null }) => {
    const path = guestZipPath(share, pick);
    setZipping(true);
    try {
      const check = await checkGuestZip(path);
      saveLink(guestZipUrl(path), check.name);
      if ("files" in pick) markSeen(pick.files.filter((id) => newIds.has(id) && items.find((i) => i.id === id)?.kind === "file"));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setZipping(false);
    }
  };

  const showInfo = (item: FileEntry) => {
    setDetailsOf(item.id);
    setShowDetails(true);
  };

  const actionsFor = (item: FileEntry): FileAction[] => {
    if (item.kind === "folder") {
      return [
        { key: "open", label: tv("open"), icon: <FolderOpen className="size-4" />, onSelect: () => open(item) },
        { key: "zip", label: tv("downloadZip"), icon: <Archive className="size-4" />, onSelect: () => void downloadZip({ files: [item.id] }) },
        { key: "details", label: tf("details.title"), icon: <Info className="size-4" />, onSelect: () => showInfo(item) },
      ];
    }
    const seen = seenIds.has(item.id);
    const has = new Set(item.tags.map((x) => x.id));
    return [
      { key: "preview", label: tf("preview"), icon: <Eye className="size-4" />, onSelect: () => setPreview(item.id) },
      { key: "download", label: t("download"), icon: <Download className="size-4" />, onSelect: () => download(item) },
      { key: "details", label: tf("details.title"), icon: <Info className="size-4" />, onSelect: () => showInfo(item) },
      {
        key: "seen",
        label: seen ? t("markUnseen") : t("markSeen"),
        icon: seen ? <EyeOff className="size-4" /> : <Check className="size-4" />,
        onSelect: () => markSeen([item.id], !seen),
      },
      ...allowedTags.map((x) => ({
        key: `tag-${x.id}`,
        label: has.has(x.id) ? t("removeTag", { tag: x.name }) : t("addTag", { tag: x.name }),
        icon: <Tag className="size-4" style={{ color: x.color }} />,
        onSelect: () => toggleTag.mutate({ share, tag: x.id, file: item.id, on: !has.has(x.id) }, { onError: (e) => toast.error(errorMessage(e)) }),
      })),
    ];
  };

  const selectedFiles = () => selectedItems.filter((i) => i.kind === "file").map((i) => i.id);
  const selectionActions = (): FileAction[] => [
    { key: "zip", label: tv("downloadZip"), icon: <Archive className="size-4" />, onSelect: () => void downloadZip({ files: [...selected] }) },
    { key: "seen", label: t("markSeen"), icon: <Check className="size-4" />, onSelect: () => markSeen(selectedFiles()) },
  ];

  const menuFor = (item: FileEntry): RowMenu =>
    selected.has(item.id) && selected.size > 1
      ? { label: tf("selectionActions"), heading: tf("selected", { count: selected.size }), actions: selectionActions() }
      : { label: tf("actionsFor", { name: item.name }), actions: actionsFor(item) };

  const badge = (item: FileEntry) =>
    newIds.has(item.id) && item.kind === "file" ? (
      <span className="shrink-0 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground" data-testid="guest-new-badge">
        {t("new")}
      </span>
    ) : null;

  const sortProps = inSearch
    ? { sort: searchSort?.sort, order: searchSort?.order, onSort: (sort: GuestSort, order: "asc" | "desc") => setSearchSort({ sort, order }) }
    : onlyNew
      ? {}
      : { sort: prefs.sort, order: prefs.order, onSort: (sort: GuestSort, order: "asc" | "desc") => setPrefs({ ...prefs, sort, order }) };

  const common = {
    items,
    isMobile,
    selected,
    onSelect: (ids: Set<number>) => setSelected(ids),
    onOpen: open,
    actionsFor,
    label: entry.item.name,
    dropOnFolders: false,
    menuFor,
    badge,
  };

  const crumbs = listing.data?.path ?? [];
  const detailsId = detailsOf ?? (selected.size === 1 ? [...selected][0] : null);
  const filtered = search.from || search.to || search.correspondent || search.type || search.tag;

  return (
    <section className="flex min-h-0 flex-1 flex-col" data-testid="guest-share">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack} data-testid="guest-back">
          <ArrowLeft className="size-4" />
          {backLabel}
        </Button>
        <nav className="flex min-w-0 flex-1 items-center gap-1 text-sm" aria-label={t("path")} data-testid="guest-path">
          <button type="button" className="truncate font-medium hover:underline" onClick={() => onFolder(null)}>
            {entry.item.name}
          </button>
          {!onlyNew &&
            !inSearch &&
            crumbs.slice(1).map((c) => (
              <span key={c.id} className="flex min-w-0 items-center gap-1">
                <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                <button type="button" className="truncate hover:underline" onClick={() => onFolder(c.id)}>
                  {c.name}
                </button>
              </span>
            ))}
        </nav>
        {!onlyNew && (
          <SortControl
            sort={inSearch ? (searchSort?.sort ?? null) : prefs.sort}
            order={inSearch ? (searchSort?.order ?? "asc") : prefs.order}
            withDate={fieldsShown}
            onChange={(sort, order) => (inSearch ? setSearchSort({ sort, order }) : setPrefs({ ...prefs, sort, order }))}
          />
        )}
        <div className="flex items-center gap-1" role="group" aria-label={tf("view.label")}>
          <Button
            variant={prefs.view === "list" ? "secondary" : "ghost"}
            size="icon-sm"
            aria-pressed={prefs.view === "list"}
            aria-label={tf("view.list")}
            title={tf("view.list")}
            onClick={() => setPrefs({ ...prefs, view: "list" })}
            data-testid="guest-view-list"
          >
            <List className="size-4" />
          </Button>
          <Button
            variant={prefs.view === "grid" ? "secondary" : "ghost"}
            size="icon-sm"
            aria-pressed={prefs.view === "grid"}
            aria-label={tf("view.grid")}
            title={tf("view.grid")}
            onClick={() => setPrefs({ ...prefs, view: "grid" })}
            data-testid="guest-view-grid"
          >
            <LayoutGrid className="size-4" />
          </Button>
          {!isMobile && (
            <Button
              variant={showDetails ? "secondary" : "ghost"}
              size="icon-sm"
              aria-pressed={showDetails}
              aria-label={tf("details.title")}
              title={tf("details.title")}
              onClick={() => setShowDetails((s) => !s)}
              data-testid="guest-details-toggle"
            >
              <Info className="size-4" />
            </Button>
          )}
        </div>
      </div>

      <div className="relative mb-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={tv("searchIn", { name: entry.item.name })}
              aria-label={tv("search")}
              className="pl-8"
              data-testid="guest-search"
            />
          </div>
          <Button variant={showFilters || filtered ? "secondary" : "outline"} size="sm" aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)} data-testid="guest-filters-toggle">
            <SlidersHorizontal className="size-4" />
            {!isMobile && tv("filters")}
          </Button>
          {isFolder && !inSearch && (
            <Button variant={onlyNew ? "default" : "outline"} size="sm" aria-pressed={onlyNew} onClick={() => setOnlyNew((v) => !v)} data-testid="guest-only-new">
              <Sparkles className="size-4" />
              {!isMobile && t("newSinceLastVisit")}
            </Button>
          )}
          {newIds.size > 0 && !inSearch && (
            <Button variant="ghost" size="sm" disabled={setSeen.isPending} onClick={() => markSeen([...newIds])}>
              <Check className="size-4" />
              {!isMobile && t("markAllSeen")}
            </Button>
          )}
          {isFolder && !inSearch && !onlyNew && (
            <Button variant="ghost" size="sm" disabled={zipping} onClick={() => void downloadZip({ folder })} data-testid="guest-download-folder">
              {zipping ? <Loader2 className="size-4 animate-spin" /> : <Archive className="size-4" />}
              {!isMobile && tv("downloadFolder")}
            </Button>
          )}
        </div>
        {showFilters && (
          <SearchFilters
            value={search}
            onChange={setSearch}
            fields={filters.data?.fields ?? false}
            correspondents={filters.data?.correspondents ?? []}
            types={filters.data?.types ?? []}
            tags={allowedTags}
          />
        )}
        {selected.size > 0 && (
          <div
            className="absolute inset-x-0 top-0 z-10 flex h-9 items-center gap-1 overflow-hidden rounded-md border border-border bg-[color-mix(in_oklab,var(--primary)_5%,var(--background))] px-2"
            role="toolbar"
            aria-label={tf("selectionActions")}
            data-testid="guest-selection-bar"
          >
            <Button variant="ghost" size="icon-sm" aria-label={tf("clearSelection")} onClick={() => setSelected(new Set())}>
              <X className="size-4" />
            </Button>
            <span className="mr-auto text-sm font-medium">{tf("selected", { count: selected.size })}</span>
            {selected.size < items.length && (
              <Button variant="ghost" size="sm" onClick={() => setSelected(new Set(items.map((i) => i.id)))}>
                {tf("selectAll")}
              </Button>
            )}
            {selectedFiles().length > 0 && (
              <Button variant="ghost" size={isMobile ? "icon-sm" : "sm"} aria-label={t("markSeen")} onClick={() => markSeen(selectedFiles())}>
                <Check className="size-4" />
                {!isMobile && t("markSeen")}
              </Button>
            )}
            <Button
              variant="ghost"
              size={isMobile ? "icon-sm" : "sm"}
              disabled={zipping}
              aria-label={tv("downloadZip")}
              onClick={() => void downloadZip({ files: [...selected] })}
              data-testid="guest-download-zip"
            >
              {zipping ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              {!isMobile && tv("downloadZip")}
            </Button>
          </div>
        )}
      </div>

      {inSearch && found.data && (
        <p className="mb-1 text-xs text-muted-foreground" data-testid="guest-search-count">
          {found.data.total > found.data.items.length ? tv("resultsCut", { shown: found.data.items.length, total: found.data.total }) : tv("results", { count: found.data.total })}
        </p>
      )}

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="min-w-0 flex-1" data-testid="guest-files">
          {loading ? (
            <Loader2 className="mx-auto mt-8 size-6 animate-spin text-muted-foreground" />
          ) : items.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">{inSearch ? tf("noResults") : onlyNew ? t("nothingNew") : t("emptyFolder")}</p>
          ) : prefs.view === "grid" ? (
            <FileGrid {...common} thumbUrl={(item) => guestThumbUrl(share, item)} />
          ) : (
            <FileTable {...common} {...sortProps} showPath={inSearch} />
          )}
        </div>
        {showDetails && !isMobile && (
          <GuestDetailsPanel
            share={share}
            file={detailsId}
            fieldsShown={fieldsShown}
            onClose={() => {
              setShowDetails(false);
              setDetailsOf(null);
            }}
          />
        )}
      </div>

      {preview !== null && files.length > 0 && (
        <GuestPreview
          share={share}
          files={files}
          initial={preview}
          caps={caps}
          onClose={() => setPreview(null)}
          onShow={(id) => {
            if (detailsOf !== null) setDetailsOf(id);
            if (newIds.has(id)) markSeen([id]);
          }}
        />
      )}
    </section>
  );
}

/**
 * The order of the list, in both the list and the grid (the list's headers
 * set it too). In a search, no order means the best match first.
 */
function SortControl({
  sort,
  order,
  withDate,
  onChange,
}: {
  sort: GuestSort | null;
  order: "asc" | "desc";
  withDate: boolean;
  onChange: (sort: GuestSort, order: "asc" | "desc") => void;
}) {
  const tv = useTranslations("guest.view");
  const tc = useTranslations("files.columns");
  const options: [GuestSort, string][] = [
    ["name", tc("name")],
    ["modified", tc("modified")],
    ...(withDate ? ([["date", tc("docDate")]] as [GuestSort, string][]) : []),
    ["size", tc("size")],
    ["type", tc("type")],
  ];
  const desc = order === "desc";
  return (
    <div className="flex items-center gap-1">
      <select
        className="h-8 rounded-md border bg-background px-2 text-sm"
        aria-label={tv("sortBy")}
        title={tv("sortBy")}
        value={sort ?? ""}
        onChange={(e) => onChange(e.target.value as GuestSort, order)}
        data-testid="guest-sort"
      >
        {sort === null && <option value="">{tv("bestMatch")}</option>}
        {options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={sort === null}
        aria-label={desc ? tv("descending") : tv("ascending")}
        title={desc ? tv("descending") : tv("ascending")}
        onClick={() => sort && onChange(sort, desc ? "asc" : "desc")}
        data-testid="guest-sort-order"
      >
        {desc ? <ArrowDownWideNarrow className="size-4" /> : <ArrowUpNarrowWide className="size-4" />}
      </Button>
    </div>
  );
}

/** Search filters: the date (the document date where the share shows it), correspondent and type, and its tags. */
function SearchFilters({
  value,
  onChange,
  fields,
  correspondents,
  types,
  tags,
}: {
  value: GuestSearch;
  onChange: (s: GuestSearch) => void;
  fields: boolean;
  correspondents: string[];
  types: string[];
  tags: MessageTag[];
}) {
  const tv = useTranslations("guest.view");
  const td = useTranslations("files.document");
  const set = (k: keyof GuestSearch) => (v: string) => onChange({ ...value, [k]: v });
  const select = "block h-8 rounded-md border bg-background px-2 text-sm";
  return (
    <div className="mt-2 flex flex-wrap items-end gap-3 rounded-md border border-border p-2 text-sm" data-testid="guest-filters">
      <label className="space-y-0.5">
        <span className="block text-xs text-muted-foreground">{fields ? tv("dateFrom") : tv("modifiedFrom")}</span>
        <Input type="date" className="h-8" value={value.from} onChange={(e) => set("from")(e.target.value)} data-testid="guest-filter-from" />
      </label>
      <label className="space-y-0.5">
        <span className="block text-xs text-muted-foreground">{fields ? tv("dateTo") : tv("modifiedTo")}</span>
        <Input type="date" className="h-8" value={value.to} onChange={(e) => set("to")(e.target.value)} data-testid="guest-filter-to" />
      </label>
      {fields && correspondents.length > 0 && (
        <label className="space-y-0.5">
          <span className="block text-xs text-muted-foreground">{td("correspondent")}</span>
          <select className={select} value={value.correspondent} onChange={(e) => set("correspondent")(e.target.value)} data-testid="guest-filter-correspondent">
            <option value="">{tv("any")}</option>
            {correspondents.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      )}
      {fields && types.length > 0 && (
        <label className="space-y-0.5">
          <span className="block text-xs text-muted-foreground">{td("type")}</span>
          <select className={select} value={value.type} onChange={(e) => set("type")(e.target.value)} data-testid="guest-filter-type">
            <option value="">{tv("any")}</option>
            {types.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      )}
      {tags.length > 0 && (
        <label className="space-y-0.5">
          <span className="block text-xs text-muted-foreground">{tv("tag")}</span>
          <select className={select} value={value.tag} onChange={(e) => set("tag")(e.target.value)} data-testid="guest-filter-tag">
            <option value="">{tv("any")}</option>
            {tags.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {(value.from || value.to || value.correspondent || value.type || value.tag) && (
        <Button variant="ghost" size="sm" onClick={() => onChange({ ...value, from: "", to: "", correspondent: "", type: "", tag: "" })}>
          <X className="size-4" />
          {tv("clearFilters")}
        </Button>
      )}
    </div>
  );
}

/**
 * The Files preview over the list's files (← → step through them): PDF with
 * its text, pictures, video and audio, office files as PDF when the server
 * converts them. Nothing to edit, no other actions; Download is a download.
 */
function GuestPreview({
  share,
  files,
  initial,
  caps,
  onClose,
  onShow,
}: {
  share: string;
  files: FileEntry[];
  initial: number;
  caps: Caps;
  onClose: () => void;
  onShow: (id: number) => void;
}) {
  const fileOf = (a: Attachment) => files.find((f) => String(f.id) === a.id);
  const attachments = useMemo<Attachment[]>(
    () => files.map((f) => ({ id: String(f.id), filename: f.name, content_type: f.mime || "application/octet-stream", size: f.size, content_id: null, inline: false })),
    [files],
  );
  const index = Math.max(0, attachments.findIndex((a) => a.id === String(initial)));
  return (
    <AttachmentPreviewer
      attachments={attachments}
      baseUrl=""
      accountId={null}
      initialIndex={index}
      onClose={onClose}
      onShow={(a) => onShow(Number(a.id))}
      officePreview={caps.office}
      heicPreview={caps.heic}
      videoTranscode={caps.video}
      urlOf={(a) => guestViewUrl(share, Number(a.id), fileOf(a)?.etag)}
      downloadUrlOf={(a) => sharedContentUrl(share, Number(a.id))}
      officeUrlOf={(a) => guestPreviewPdfUrl(share, Number(a.id))}
      heicUrlOf={(a) => guestPreviewJpgUrl(share, Number(a.id))}
      videoUrlOf={(a) => guestVideoUrl(share, Number(a.id))}
      posterUrlOf={(a) => {
        const f = fileOf(a);
        return f && caps.videoThumbs ? guestThumbUrl(share, f) : null;
      }}
    />
  );
}
