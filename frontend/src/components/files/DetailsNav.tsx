"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useFileTag } from "@/hooks/useFiles";
import { useTranslations } from "@/lib/i18n";
import { isTypingTarget } from "@/lib/shortcuts/engine";
import { useUiStore } from "@/stores/useUiStore";
import type { FileEntry } from "@/types/files";

/** Stepping through the files of the list from a file's details. */
export interface FileNav {
  /** Where the file is among the list's files (from 0). */
  index: number;
  /** How many files the list has (with those not loaded yet). */
  total: number;
  /** null: the first file. */
  prev: (() => void) | null;
  /** null: the last file. */
  next: (() => void) | null;
  /** Show this file's details. */
  go: (id: number) => void;
}

/**
 * The previous and next file of the list as it is shown (the folder, the
 * search results or a saved view, in their order; folders are passed
 * over) for the file `current`, null when it is not in the list. At the end
 * of what is loaded, *next* loads the next page and goes on there. With
 * `keys`, `j` and `k` step too (not while typing, in a dialog or a menu,
 * or with keyboard shortcuts off).
 */
export function useFileNav({
  items,
  current,
  go,
  hasMore = false,
  more,
  totalItems,
  keys = false,
}: {
  items: FileEntry[];
  current: number | null;
  go: (id: number) => void;
  /** More of the list is on the server. */
  hasMore?: boolean;
  more?: () => void;
  /** The list's length on the server (folders and files). */
  totalItems?: number;
  keys?: boolean;
}): FileNav | null {
  const files = useMemo(() => items.filter((i) => i.kind === "file"), [items]);
  const index = current === null ? -1 : files.findIndex((f) => f.id === current);
  // Waiting for the next page: the file it was asked from, and where it was.
  const [advance, setAdvance] = useState<{ id: number; index: number } | null>(null);
  if (advance) {
    const at = files.findIndex((f) => f.id === advance.id);
    // The file may have left the list meanwhile (its review tag taken off
    // in a saved view of that tag): the one now in its place.
    const target = at >= 0 ? files[at + 1] : files[advance.index];
    if (target) {
      setAdvance(null);
      go(target.id);
    } else if (!hasMore) setAdvance(null);
  }

  const prev = index > 0 ? () => go(files[index - 1].id) : null;
  const next =
    index < 0
      ? null
      : index + 1 < files.length
        ? () => go(files[index + 1].id)
        : hasMore && more
          ? () => {
              setAdvance({ id: files[index].id, index });
              more();
            }
          : null;

  const stepRef = useRef({ prev, next });
  useEffect(() => {
    stepRef.current = { prev, next };
  });
  const off = useUiStore((s) => s.shortcutPreset === "off");
  useEffect(() => {
    if (!keys || off) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== "j" && e.key !== "k")) return;
      const target = e.target instanceof Element ? e.target : null;
      if (isTypingTarget(target) || target?.closest("[role=menu]")) return;
      // Not under a dialog (rename, move, the preview), except the details' own sheet on a phone.
      if (document.querySelector("[role=dialog]") && !target?.closest("[data-testid=file-details]")) return;
      const step = e.key === "j" ? stepRef.current.next : stepRef.current.prev;
      if (!step) return;
      e.preventDefault();
      step();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, off]);

  if (index < 0) return null;
  const total = hasMore && totalItems !== undefined ? files.length + Math.max(0, totalItems - items.length) : files.length;
  return { index, total, prev, next, go };
}

/**
 * *Done* for a file with the review tag (Settings → Files → Document
 * fields): takes the tag off and shows the next file, with Undo (the tag
 * back on, and the file shown again).
 */
function ReviewDone({ file, nav }: { file: FileEntry; nav: FileNav | null }) {
  const t = useTranslations("files.details");
  const tc = useTranslations("common");
  const { data: prefs } = useDisplayPreferences();
  const tag = useFileTag();
  const review = file.tags.find((x) => x.id === prefs?.files_review_tag);
  if (!review || file.trashed_at !== null) return null;
  const done = () => {
    const id = file.id;
    // Not mutate's own onSuccess: the details move on to the next file at
    // once, and this button is gone before the server answers.
    tag
      .mutateAsync({ ids: [id], tagId: review.id, on: false })
      .then(() =>
        toast.success(t("doneToast", { name: file.name }), {
          action: {
            label: tc("undo"),
            onClick: () => {
              tag.mutate({ ids: [id], tagId: review.id, on: true });
              nav?.go(id);
            },
          },
        }),
      )
      // A refusal is said by the mutation itself.
      .catch(() => undefined);
    nav?.next?.();
  };
  return (
    <Button size="xs" className="ml-auto" title={t("doneHint", { tag: review.name })} disabled={tag.isPending} onClick={done} data-testid="file-review-done">
      <Check className="size-3.5" />
      {t("done")}
    </Button>
  );
}

/**
 * Under the details' header: the previous and next file of the list and
 * where this one is ("3 / 41"), and *Done* for a file to review (`review`:
 * My files; a share's recipient has no review tag). Nothing when neither
 * applies.
 */
export function DetailsNavBar({ file, nav, review = true }: { file: FileEntry; nav: FileNav | null; review?: boolean }) {
  return review ? <ReviewNavBar file={file} nav={nav} /> : <NavBar file={file} nav={nav} reviewing={false} />;
}

function ReviewNavBar({ file, nav }: { file: FileEntry; nav: FileNav | null }) {
  const { data: prefs } = useDisplayPreferences();
  const reviewing = file.tags.some((x) => x.id === prefs?.files_review_tag) && file.trashed_at === null;
  return <NavBar file={file} nav={nav} reviewing={reviewing} />;
}

function NavBar({ file, nav, reviewing }: { file: FileEntry; nav: FileNav | null; reviewing: boolean }) {
  const t = useTranslations("files.details");
  const keys = useUiStore((s) => s.shortcutPreset !== "off");
  if (!nav && !reviewing) return null;
  return (
    <div className="flex items-center gap-1 border-b border-border px-3 py-1.5" data-testid="file-details-nav">
      {nav && (
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("prev")}
            title={keys ? `${t("prev")} (k)` : t("prev")}
            disabled={!nav.prev}
            onClick={() => nav.prev?.()}
            data-testid="file-details-prev"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground" title={t("position", { index: nav.index + 1, total: nav.total })} data-testid="file-details-position">
            {nav.index + 1} / {nav.total}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("next")}
            title={keys ? `${t("next")} (j)` : t("next")}
            disabled={!nav.next}
            onClick={() => nav.next?.()}
            data-testid="file-details-next"
          >
            <ChevronRight className="size-4" />
          </Button>
        </>
      )}
      {reviewing && <ReviewDone file={file} nav={nav} />}
    </div>
  );
}
