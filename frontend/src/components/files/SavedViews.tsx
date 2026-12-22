"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Bookmark, BookmarkPlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDeleteSavedSearch, useSaveSearch, useSavedSearches } from "@/hooks/useSavedSearches";
import { errorMessage } from "@/lib/apiErrors";
import { FILES_SORTS, type FilesPlace, type FilesSort, sortOfQuery, withSort } from "@/lib/filesPlace";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Save the Files search as a view: a name, and the order its results come
 * in (`sort:`, kept in the query with its `in:` folder and filters). Views
 * are saved searches of their own kind (`?kind=files`), on every device.
 */
export function SaveViewDialog({ query, onClose, onSaved }: { query: string; onClose: () => void; onSaved?: (query: string) => void }) {
  const t = useTranslations("files.views");
  const tc = useTranslations("common");
  const save = useSaveSearch("files");
  const [name, setName] = useState("");
  const [sort, setSort] = useState<FilesSort | "">(sortOfQuery(query) ?? "");
  const finalQuery = withSort(query, sort || null);
  const valid = name.trim() !== "" && finalQuery.trim() !== "";

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!valid || save.isPending) return;
    save.mutate(
      { name: name.trim(), query: finalQuery },
      {
        onSuccess: () => {
          toast.success(t("saved", { name: name.trim() }));
          onSaved?.(finalQuery);
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  }

  return (
    <Dialog
      title={t("saveTitle")}
      description={t("saveDescription")}
      onClose={onClose}
      size="sm"
      testId="save-view-dialog"
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="save-view-form" size="sm" disabled={!valid || save.isPending}>
            {save.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {tc("save")}
          </Button>
        </>
      }
    >
      <form id="save-view-form" onSubmit={submit} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="view-name">{t("name")}</Label>
          <Input id="view-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} autoFocus />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="view-sort">{t("sort")}</Label>
          <select
            id="view-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as FilesSort | "")}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">{t("sorts.relevance")}</option>
            {FILES_SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`sorts.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <p className="break-words text-xs text-muted-foreground">
          {t("search")} <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">{finalQuery}</code>
        </p>
        <p className="text-xs text-muted-foreground">{t("folderHint")}</p>
      </form>
    </Dialog>
  );
}

/** The *Save view* button beside the Files search (once there is a search). */
export function SaveViewButton({ query }: { query: string }) {
  const t = useTranslations("files.views");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label={t("save")}
        title={t("save")}
        data-testid="save-view"
      >
        <BookmarkPlus className="size-4" />
      </button>
      {open && <SaveViewDialog query={query} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The saved views in the Files sidebar: a click opens the search, × removes it. */
export function SavedViewsList({ place, onPlace, itemClass, activeClass }: { place: FilesPlace; onPlace: (p: FilesPlace) => void; itemClass: string; activeClass: string }) {
  const t = useTranslations("files.views");
  const { data } = useSavedSearches("files");
  const remove = useDeleteSavedSearch("files");
  const views = data ?? [];
  if (views.length === 0) return null;
  return (
    <>
      <div aria-hidden className="my-2 h-px bg-border" />
      <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("title")}</p>
      <ul className="space-y-0.5" aria-label={t("title")} data-testid="files-views">
        {views.map((v) => {
          const active = place.kind === "search" && place.query === v.query;
          return (
            <li key={v.id} className="group relative">
              <button
                type="button"
                onClick={() => onPlace({ kind: "search", query: v.query })}
                className={cn(itemClass, "pr-7", active && activeClass)}
                aria-current={active ? "page" : undefined}
                title={v.query}
              >
                <Bookmark className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 truncate">{v.name}</span>
              </button>
              <button
                type="button"
                onClick={() => remove.mutate(v.id, { onError: (err) => toast.error(errorMessage(err)) })}
                className="absolute top-1/2 right-1 -translate-y-1/2 rounded p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
                aria-label={t("remove", { name: v.name })}
              >
                <X className="size-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
