"use client";

import { useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import { ArrowDown, ArrowUp, ChevronRight, MoreHorizontal, Tag } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { collectDataTransfer, dragHasFiles } from "@/lib/filesUpload";
import { endFilesDrag, moveDropHandlers, startFilesDrag } from "@/lib/filesDrag";
import { fileContentPath, fileThumbUrl } from "@/hooks/useFiles";
import { useTags } from "@/hooks/useTags";
import { useUploadStore } from "@/stores/useUploadStore";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Highlighted } from "@/components/mail/Highlighted";
import type { FileEntry, FileSort } from "@/types/files";
import type { MessageTag } from "@/types/generated/MessageTag";
import { RetentionMark } from "./FolderRetention";
import { FileTags, FileTypeIcon, TagChecklist, fileDate, fileSize, useFileTypeLabel } from "./parts";
import { searchTerm, tagTerm } from "./filterQuery";
import { RowTags } from "./RowTags";
import { RowThumb, thumbFit, useThumbCaps } from "./FileGrid";
import { appLocale } from "@/lib/dateLocale";

/** A document date (`YYYY-MM-DD`) as seconds at local midnight, for `fileDate`. */
export function docDateSeconds(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).getTime() / 1000;
}

/**
 * A document date as the list shows it: a day, without a time (it has none;
 * through `fileDate` it read "1 Dec 00:00"), the year when not this one.
 */
export function docDateText(date: string, now: Date = new Date()): string {
  const [y, m, d] = date.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  if (isNaN(day.getTime())) return date;
  return day.toLocaleDateString(appLocale(), y === now.getFullYear() ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
}

/** An action on an item: in its ⋯ menu (a sheet on phones). */
export interface FileAction {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
}

/** What a row's context menu holds: its ⋯ actions, or those of the selection (with tagging). */
export interface RowMenu {
  label: string;
  /** Shown above the actions (the selection's count). */
  heading?: string;
  actions: FileAction[];
  tags?: { applied: Set<string>; partly: Set<string>; onToggle: (tag: MessageTag, on: boolean) => void };
}

const MENU = "z-50 min-w-48 rounded-md border border-border bg-popover p-1 shadow-md";
const MENU_ITEM = "flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent";

function TagSubmenu({ tags: { applied, partly, onToggle } }: { tags: NonNullable<RowMenu["tags"]> }) {
  const t = useTranslations("files");
  // Loaded before the submenu opens.
  useTags();
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger className={cn(MENU_ITEM, "data-[state=open]:bg-accent")}>
        <Tag className="size-4" />
        {t("tag")}
        <ChevronRight className="ml-auto size-3.5 text-muted-foreground" aria-hidden />
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent sideOffset={4} className={cn(MENU, "max-h-72 overflow-y-auto")} data-testid="files-tag-menu">
          {/* The field doesn't take the focus: the submenu opens on hover. */}
          <TagChecklist area="files" applied={applied} partly={partly} onToggle={onToggle} menu="context" autoFocus={false} />
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  );
}

/**
 * An item's ⋯ button: a menu on a desktop, a sheet on phones. `open` and
 * `onOpenChange` open the sheet from elsewhere (a long press on a tile).
 */
export function ActionsMenu({
  item,
  actions,
  isMobile,
  open: openProp,
  onOpenChange,
  className,
}: {
  item: FileEntry;
  actions: FileAction[];
  isMobile: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}) {
  const t = useTranslations("files");
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => (onOpenChange ? onOpenChange(o) : setOpenState(o));
  const label = t("actionsFor", { name: item.name });
  const trigger = (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={isMobile ? () => setOpen(true) : undefined}
      className={cn("flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground", className)}
      data-testid="file-actions"
    >
      <MoreHorizontal className="size-4" />
    </button>
  );
  if (isMobile) {
    return (
      <>
        {trigger}
        <Sheet open={open} onClose={() => setOpen(false)} title={label} testId="file-actions-sheet">
          <div className="flex items-center gap-2 border-b border-border px-4 pb-3 pt-1">
            <FileTypeIcon type={item.file_type} className="size-5" />
            <span className="min-w-0 truncate text-sm font-medium">{item.name}</span>
          </div>
          <ul className="py-1">
            {actions.map((a) => (
              <li key={a.key}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    a.onSelect();
                  }}
                  className={cn("flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm hover:bg-accent", a.destructive && "text-destructive")}
                >
                  {a.icon}
                  {a.label}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      </>
    );
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={MENU}>
          {actions.map((a) => (
            <DropdownMenu.Item key={a.key} onSelect={a.onSelect} className={cn(MENU_ITEM, a.destructive && "text-destructive")}>
              {a.icon}
              {a.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * Selecting by clicks: a click selects the item alone, Ctrl/⌘ adds or
 * takes it off, Shift selects the range from the last one clicked.
 */
export function useClickSelect(items: FileEntry[], selected: Set<number>, onSelect: (ids: Set<number>, last?: number) => void) {
  const [anchor, setAnchor] = useState<number | null>(null);
  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAnchor(id);
    onSelect(next, id);
  };
  const selectOne = (id: number) => {
    setAnchor(id);
    onSelect(new Set([id]), id);
  };
  /** From the anchor to `id` (the anchor stays). */
  const selectRange = (id: number) => {
    if (anchor === null) return selectOne(id);
    const a = items.findIndex((i) => i.id === anchor);
    const b = items.findIndex((i) => i.id === id);
    if (a < 0) return selectOne(id);
    const [from, to] = a < b ? [a, b] : [b, a];
    onSelect(new Set(items.slice(from, to + 1).map((i) => i.id)), id);
  };
  const click = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, item: FileEntry) => {
    if (e.shiftKey && anchor !== null) selectRange(item.id);
    else if (e.metaKey || e.ctrlKey) toggle(item.id);
    else selectOne(item.id);
  };
  return { toggle, selectOne, selectRange, click };
}

/** The drag start of an item: a selected one takes the selection, any other only itself. */
export function useDragItems(items: FileEntry[], selected: Set<number>) {
  const t = useTranslations("files");
  return (e: DragEvent, item: FileEntry) => {
    const dragged = selected.has(item.id) ? items.filter((i) => selected.has(i.id)) : [item];
    // The file under the pointer goes out as a download too (#123); a folder not.
    const out = item.kind === "file" ? { mime: item.mime, name: item.name, path: fileContentPath(item.id) } : null;
    startFilesDrag(e, dragged, dragged.length === 1 ? dragged[0].name : t("dragItems", { count: dragged.length }), out);
  };
}

/**
 * Folders as drop targets: items of the view dragged onto one move there
 * (`onMoveInto`), files from the computer go up into it (`dropOnFolders`).
 * `dropOn`: the folder marked while something can be dropped on it.
 */
export function useFolderDrop(dropOnFolders: boolean, onMoveInto?: (ids: number[], target: number | null) => void) {
  const enqueue = useUploadStore((s) => s.enqueue);
  const [dropOn, setDropOn] = useState<number | null>(null);
  const dropProps = (item: FileEntry) => {
    if (item.kind !== "folder" || item.trashed_at !== null || (!dropOnFolders && !onMoveInto)) return {};
    const move = onMoveInto && moveDropHandlers(item.id, [item.id], onMoveInto, (on) => setDropOn((d) => (on ? item.id : d === item.id ? null : d)));
    return {
      onDragOver: (e: DragEvent) => {
        if (move && move.onDragOver(e)) return;
        if (!dropOnFolders || !dragHasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDropOn(item.id);
      },
      onDragLeave: () => setDropOn((d) => (d === item.id ? null : d)),
      onDrop: (e: DragEvent) => {
        if (move && move.onDrop(e)) return;
        if (!dropOnFolders || !dragHasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropOn(null);
        void collectDataTransfer(e.dataTransfer).then((u) => enqueue(u, item.id));
      },
    };
  };
  return { dropOn, dropProps };
}

/** A correspondent or document type in the list: with `onFilter` a click searches Files for it. */
function FilterCell({ value, op, onFilter }: { value: string | null | undefined; op: "correspondent" | "doctype"; onFilter?: (query: string) => void }) {
  const t = useTranslations("files.document");
  if (!value) return null;
  if (!onFilter) return <>{value}</>;
  const label = t(op === "correspondent" ? "filterCorrespondent" : "filterType", { name: value });
  return (
    <button type="button" className="max-w-full truncate text-left hover:text-foreground hover:underline" title={label} onClick={() => onFilter(searchTerm(op, value))}>
      {value}
    </button>
  );
}

/** Opens the context menu at an item (from the keyboard): over its name. */
export function openMenuAt(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 32, clientY: r.top + r.height / 2 }));
}

/**
 * The context menu's content (inside a `ContextMenu.Root`): an item's
 * actions, or the selection's with its heading and tags. The focus goes
 * back to `returnTo` when it closes, also when it was opened from the keyboard.
 */
export function FileContextMenu({ menu, returnTo }: { menu: RowMenu | null; returnTo: { current: HTMLElement | null } }) {
  const menuItems = (destructive: boolean) =>
    menu?.actions
      .filter((a) => !!a.destructive === destructive)
      .map((a) => (
        <ContextMenu.Item key={a.key} onSelect={a.onSelect} className={cn(MENU_ITEM, a.destructive && "text-destructive")}>
          {a.icon}
          {a.label}
        </ContextMenu.Item>
      ));
  return (
    <ContextMenu.Portal>
      {menu && (
        <ContextMenu.Content
          aria-label={menu.label}
          className={MENU}
          data-testid="file-context-menu"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (returnTo.current?.isConnected) returnTo.current.focus();
          }}
        >
          {menu.heading && <ContextMenu.Label className="px-2 py-1 text-xs font-medium text-muted-foreground">{menu.heading}</ContextMenu.Label>}
          {menuItems(false)}
          {menu.tags && <TagSubmenu tags={menu.tags} />}
          {menuItems(true)}
        </ContextMenu.Content>
      )}
    </ContextMenu.Portal>
  );
}

function SortHeader({
  column,
  label,
  sort,
  order,
  onSort,
  className,
}: {
  column: FileSort;
  label: string;
  sort?: FileSort;
  order?: "asc" | "desc";
  onSort?: (sort: FileSort, order: "asc" | "desc") => void;
  className?: string;
}) {
  const active = sort === column;
  if (!onSort) return <th className={cn("px-2 py-2 font-medium", className)}>{label}</th>;
  return (
    <th className={cn("px-2 py-2 font-medium", className)} aria-sort={active ? (order === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        onClick={() => onSort(column, active && order === "asc" ? "desc" : "asc")}
        className="inline-flex items-center gap-1 rounded hover:text-foreground"
      >
        {label}
        {active && (order === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
      </button>
    </th>
  );
}

/**
 * The list of a place: folders and files with their icon, name, change
 * date, size and tags (a second line on phones), a checkbox to select, and
 * a ⋯ menu. A click on the name opens (a folder, or the preview); a click
 * elsewhere on the row selects it (Ctrl/⌘ adds, Shift a range). Files and
 * folders dragged from the computer onto a folder row go up into it; on a
 * desktop rows (the selection, or the row alone) are dragged onto a folder
 * row to move them there. A right-click (or Shift+F10, the context-menu
 * key) opens the row's actions at the pointer, or the selection's when the
 * row is one of several selected.
 */
export function FileTable({
  items,
  isMobile,
  selected,
  onSelect,
  onOpen,
  actionsFor,
  showPath = false,
  onShowInFolder,
  sort,
  order,
  onSort,
  label,
  selecting = false,
  dropOnFolders = true,
  onMoveInto,
  menuFor,
  onFilter,
  badge,
  thumbUrl = fileThumbUrl,
}: {
  items: FileEntry[];
  isMobile: boolean;
  selected: Set<number>;
  onSelect: (ids: Set<number>, last?: number) => void;
  onOpen: (item: FileEntry) => void;
  actionsFor: (item: FileEntry) => FileAction[];
  /** The folders an item is in (search, recent and the trash). */
  showPath?: boolean;
  /** With `showPath`: the path opens the file's folder. */
  onShowInFolder?: (item: FileEntry) => void;
  sort?: FileSort;
  order?: "asc" | "desc";
  onSort?: (sort: FileSort, order: "asc" | "desc") => void;
  label: string;
  /** Phones: checkboxes shown (selecting from the ⋯ sheet). */
  selecting?: boolean;
  /** Uploads dropped on a folder row go into it. */
  dropOnFolders?: boolean;
  /** Rows can be dragged (desktop) and dropped on folder rows, which moves them there. */
  onMoveInto?: (ids: number[], target: number | null) => void;
  /** The context menu of a row (desktop); without it the row's ⋯ actions. */
  menuFor?: (item: FileEntry) => RowMenu;
  /** A click on a row's tag, correspondent or document type searches Files for it. */
  onFilter?: (query: string) => void;
  /** A mark after an item's name (a share's recipient: *New*). */
  badge?: (item: FileEntry) => ReactNode;
  /** A file's thumbnail (the grid's), in place of its type icon; by default one of My files. */
  thumbUrl?: (item: FileEntry) => string;
}) {
  const t = useTranslations("files");
  const thumbsOf = useThumbCaps();
  const typeLabel = useFileTypeLabel();
  const { toggle, selectOne, selectRange, click } = useClickSelect(items, selected, onSelect);
  const [menuItem, setMenuItem] = useState<FileEntry | null>(null);
  const menuRow = useRef<HTMLElement | null>(null);
  const allSelected = items.length > 0 && items.every((i) => selected.has(i.id));
  const showChecks = !isMobile || selecting || selected.size > 0;

  const clickRow = (e: MouseEvent, item: FileEntry) => {
    if ((e.target as HTMLElement).closest("button, a, input, [role=menuitem]")) return;
    if (isMobile) {
      if (showChecks && selected.size > 0) toggle(item.id);
      else onOpen(item);
      return;
    }
    click(e, item);
  };

  /** A right-click on a row not selected selects it alone; the menu then opens (the tbody's trigger). */
  const rowMenu = (e: MouseEvent<HTMLTableRowElement>, item: FileEntry) => {
    if (isMobile) return;
    // From the keyboard a browser may give no position: open it at the row.
    if (e.clientX === 0 && e.clientY === 0) {
      e.preventDefault();
      e.stopPropagation();
      openMenuAt(e.currentTarget);
      return;
    }
    if (!selected.has(item.id)) selectOne(item.id);
    menuRow.current = e.currentTarget;
    setMenuItem(item);
  };

  const keyRow = (e: KeyboardEvent<HTMLTableRowElement>, item: FileEntry, index: number) => {
    if (!isMobile && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
      e.preventDefault();
      openMenuAt(e.currentTarget);
      return;
    }
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") {
      e.preventDefault();
      onOpen(item);
    } else if (e.key === " ") {
      e.preventDefault();
      toggle(item.id);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey) {
      // (Alt+↑ is the panel's: up a folder.) The selection goes along, as in
      // the grid (Shift: the range, Ctrl/⌘: only the focus), so the details
      // and the preview pane follow.
      e.preventDefault();
      const to = index + (e.key === "ArrowDown" ? 1 : -1);
      const rows = (e.currentTarget.parentElement?.children ?? []) as HTMLCollectionOf<HTMLElement>;
      rows[to]?.focus();
      const target = items[to];
      if (!target || isMobile || e.ctrlKey || e.metaKey) return;
      if (e.shiftKey) selectRange(target.id);
      else selectOne(target.id);
    }
  };

  const canDrag = !!onMoveInto && !isMobile;
  // Document columns (date, correspondent, type) when any item here has document fields.
  const docCols = !isMobile && items.some((i) => i.document);
  // Sorted by the document date: the date column shows it (the sort's key: the
  // document date, else when the file last changed) under "Date", so the order
  // and the dates shown agree, and the separate Date column goes.
  const byDocDate = sort === "date";

  const dragStart = useDragItems(items, selected);
  const { dropOn, dropProps } = useFolderDrop(dropOnFolders, onMoveInto);

  // The item may have gone (moved, deleted) while its menu was open.
  const menuTarget = menuItem && items.find((i) => i.id === menuItem.id);
  const menu: RowMenu | null = menuTarget ? (menuFor?.(menuTarget) ?? { label: t("actionsFor", { name: menuTarget.name }), actions: actionsFor(menuTarget) }) : null;

  return (
    <ContextMenu.Root>
      {/* The columns the list's width has room for: the name first (Type, then Size, then the date give way; a narrow list beside the preview pane is names only). */}
      <div className="@container/files">
      <table className="w-full table-fixed border-collapse text-sm" aria-label={label} data-testid="file-table">
        {/* Phones: no header row (the second line of each row says what it holds; a hidden thead still took its height). */}
        {!isMobile && (
        <thead className="sticky top-0 z-10 bg-background text-left text-xs text-muted-foreground">
          <tr className="border-b border-border">
            {showChecks && (
              <th className="w-10 px-2 py-2">
                <input
                  type="checkbox"
                  className="size-4 align-middle accent-primary"
                  checked={allSelected}
                  aria-label={t("selectAll")}
                  onChange={() => onSelect(allSelected ? new Set() : new Set(items.map((i) => i.id)))}
                />
              </th>
            )}
            <SortHeader column="name" label={t("columns.name")} sort={sort} order={order} onSort={onSort} />
            {!isMobile && (
              <SortHeader
                column={byDocDate ? "date" : "modified"}
                label={byDocDate ? t("columns.docDate") : t("columns.modified")}
                sort={sort}
                order={order}
                onSort={onSort}
                className="hidden w-28 @sm/files:table-cell @2xl/files:w-36"
              />
            )}
            {!isMobile && <SortHeader column="size" label={t("columns.size")} sort={sort} order={order} onSort={onSort} className="hidden w-20 text-right @xl/files:table-cell" />}
            {!isMobile && <SortHeader column="type" label={t("columns.type")} sort={sort} order={order} onSort={onSort} className="hidden w-28 @3xl/files:table-cell" />}
            {docCols && !byDocDate && <SortHeader column="date" label={t("columns.docDate")} sort={sort} order={order} onSort={onSort} className="hidden w-28 @2xl/files:table-cell" />}
            {docCols && <th className="hidden w-36 px-2 py-2 font-medium @4xl/files:table-cell">{t("columns.correspondent")}</th>}
            {docCols && <th className="hidden w-28 px-2 py-2 font-medium @5xl/files:table-cell">{t("columns.docType")}</th>}
            <th className="w-10 px-2 py-2">
              <span className="sr-only">{t("columns.actions")}</span>
            </th>
          </tr>
        </thead>
        )}
        <ContextMenu.Trigger asChild disabled={isMobile}>
          <tbody>
            {items.map((item, index) => {
              const isSel = selected.has(item.id);
              const meta = item.kind === "folder" ? fileDate(item.modified_at) : `${fileSize(item.size)} · ${fileDate(item.modified_at)}`;
              return (
                <tr
                  key={item.id}
                  tabIndex={0}
                  aria-selected={isSel}
                  onClick={(e) => clickRow(e, item)}
                  onDoubleClick={() => !isMobile && onOpen(item)}
                  // A double-click's second press would select words on the page the folder opens to.
                  onMouseDown={(e) => e.detail > 1 && e.preventDefault()}
                  onKeyDown={(e) => keyRow(e, item, index)}
                  onContextMenu={(e) => rowMenu(e, item)}
                  aria-keyshortcuts={isMobile ? undefined : "Shift+F10"}
                  className={cn(
                    "group border-b border-border outline-none focus-visible:bg-accent/60",
                    isSel ? "bg-primary/10" : "hover:bg-accent/40",
                    dropOn === item.id && "outline-2 -outline-offset-2 outline-primary",
                  )}
                  data-testid="file-row"
                  data-kind={item.kind}
                  data-file-id={item.id}
                  draggable={canDrag || undefined}
                  onDragStart={canDrag ? (e) => dragStart(e, item) : undefined}
                  onDragEnd={canDrag ? endFilesDrag : undefined}
                  {...dropProps(item)}
                >
                  {showChecks && (
                    <td className="w-10 px-2 py-1.5">
                      <input
                        type="checkbox"
                        className="size-4 align-middle accent-primary"
                        checked={isSel}
                        aria-label={t("selectItem", { name: item.name })}
                        onChange={() => toggle(item.id)}
                      />
                    </td>
                  )}
                  <td className={cn("px-2", isMobile ? "py-2" : "py-1.5")}>
                    <div className="flex min-w-0 items-center gap-2.5">
                      <RowThumb item={item} fit={thumbFit(item, thumbsOf)} src={thumbUrl(item)} className={isMobile ? "size-9" : "size-6"} />
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpen(item)}
                            // The name first: it keeps at least 10rem (or all of a shorter one) beside the tags.
                            className="min-w-[min(10rem,100%)] shrink truncate text-left hover:underline"
                            title={item.name}
                            data-testid="file-name"
                          >
                            {item.name}
                          </button>
                          <RetentionMark item={item} />
                          {badge?.(item)}
                          {!isMobile && <RowTags tags={item.tags} onPick={onFilter && ((x) => onFilter(tagTerm(x)))} />}
                        </div>
                        {(isMobile || (showPath && item.path)) && (
                          <div className="truncate text-xs text-muted-foreground">
                            {isMobile ? meta : null}
                            {showPath && item.path ? (
                              // A deleted item has no folder to show it in.
                              onShowInFolder && item.trashed_at === null ? (
                                <>
                                  {isMobile ? " · " : ""}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onShowInFolder(item);
                                    }}
                                    className="hover:text-foreground hover:underline"
                                    title={item.path}
                                  >
                                    {item.path}
                                  </button>
                                </>
                              ) : (
                                `${isMobile ? " · " : ""}${item.path}`
                              )
                            ) : null}
                          </div>
                        )}
                        {item.snippet && (
                          // Search: the words around the match in the file's text.
                          <div className="line-clamp-2 text-xs text-muted-foreground" data-testid="file-snippet">
                            <Highlighted text={item.snippet} ranges={item.snippet_highlights ?? []} />
                          </div>
                        )}
                        {isMobile && item.tags.length > 0 && <FileTags tags={item.tags} className="mt-0.5" />}
                      </div>
                    </div>
                  </td>
                  {!isMobile && (
                    <td className="hidden truncate px-2 py-1.5 text-xs text-muted-foreground @sm/files:table-cell" data-testid="file-date">
                      {byDocDate && item.document?.date ? (
                        docDateText(item.document.date)
                      ) : byDocDate ? (
                        // No document date: sorted by when it last changed, said so.
                        <span className="italic" title={t("columns.modified")}>
                          {fileDate(item.modified_at)}
                        </span>
                      ) : (
                        fileDate(item.modified_at)
                      )}
                    </td>
                  )}
                  {!isMobile && <td className="hidden px-2 py-1.5 text-right text-xs text-muted-foreground @xl/files:table-cell">{item.kind === "folder" ? "—" : fileSize(item.size)}</td>}
                  {!isMobile && <td className="hidden truncate px-2 py-1.5 text-xs text-muted-foreground @3xl/files:table-cell">{typeLabel(item.file_type)}</td>}
                  {docCols && !byDocDate && (
                    <td className="hidden truncate px-2 py-1.5 text-xs text-muted-foreground @2xl/files:table-cell" data-testid="file-doc-date">
                      {item.document?.date ? docDateText(item.document.date) : ""}
                    </td>
                  )}
                  {docCols && (
                    <td className="hidden truncate px-2 py-1.5 text-xs text-muted-foreground @4xl/files:table-cell" title={item.document?.correspondent ?? undefined}>
                      <FilterCell value={item.document?.correspondent} op="correspondent" onFilter={onFilter} />
                    </td>
                  )}
                  {docCols && (
                    <td className="hidden truncate px-2 py-1.5 text-xs text-muted-foreground @5xl/files:table-cell">
                      <FilterCell value={item.document?.doc_type} op="doctype" onFilter={onFilter} />
                    </td>
                  )}
                  <td className="w-10 px-1 py-1">
                    <ActionsMenu item={item} actions={actionsFor(item)} isMobile={isMobile} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </ContextMenu.Trigger>
      </table>
      </div>
      <FileContextMenu menu={menu} returnTo={menuRow} />
    </ContextMenu.Root>
  );
}
