"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";
import { errorMessage } from "@/lib/apiErrors";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useCreateTag } from "@/hooks/useTags";
import { tagsForArea, type TagArea } from "@/lib/tagScope";
import type { Tag } from "@/types/tag";

/** The tags whose name holds the text typed (any case), in their own order. */
export function filterTags(tags: Tag[], query: string): Tag[] {
  const q = query.trim().toLowerCase();
  if (!q) return tags;
  return tags.filter((tag) => tag.name.toLowerCase().includes(q));
}

/** Whether "Create tag …" is offered: text typed that no tag is named (any case). */
export function offersCreate(tags: Tag[], query: string): boolean {
  const q = query.trim().toLowerCase();
  return q.length > 0 && !tags.some((tag) => tag.name.toLowerCase() === q);
}

/** Touch screens: a field focused by itself would bring up the keyboard. */
export const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

interface TagFilterMenuProps {
  tags: Tag[];
  /**
   * The part of Rave the menu is in: with nothing typed it lists the tags
   * used there (and new ones, and `applied`); typing finds every tag.
   */
  area?: TagArea;
  /** Tags the message has (a check mark beside them); none for a selection. */
  applied?: ReadonlySet<string>;
  /** A tag picked (clicked, or Enter on the highlighted one). */
  onPick: (tagId: string) => void;
  /** Escape: the menu closes (the focus goes back where it was first). */
  onClose: () => void;
  /** The pick closes the menu (a selection's menu): the focus goes back first. */
  closesOnPick?: boolean;
  /** Shown when there are no tags at all. */
  emptyLabel: string;
  /** Something after a tag's row (the selection's "remove tag" button). */
  trailing?: (tag: Tag) => ReactNode;
  /** The rows' classes (padding differs between the popovers and the phone's panel). */
  itemClassName?: string;
}

/**
 * The tag list of the l key (and the Tags buttons): a field at the top that
 * narrows the list as you type, arrow keys through what is left, Enter to
 * pick, Escape to close, and "Create tag …" for a name no tag has yet, which
 * makes the tag and picks it. The field takes the focus when the list opens,
 * except on touch screens, where it would bring up the keyboard.
 */
export function TagFilterMenu({
  tags,
  area,
  applied,
  onPick,
  onClose,
  closesOnPick = false,
  emptyLabel,
  trailing,
  itemClassName,
}: TagFilterMenuProps) {
  const t = useTranslations("tags");
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // Where the focus was when the list opened (a list row, the reading pane, a button).
  const returnTo = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const isMobile = useIsMobile();
  const touch = useMediaQuery(TOUCH_QUERY);
  const createTag = useCreateTag();

  const shown = useMemo(() => filterTags(tagsForArea(tags, area, applied, query), query), [tags, area, applied, query]);
  // Tags used only elsewhere, left out until something is typed.
  const elsewhere = query.trim() ? 0 : tags.length - shown.length;
  const canCreate = offersCreate(tags, query);
  const count = shown.length + (canCreate ? 1 : 0);
  const highlighted = Math.min(active, Math.max(count - 1, 0));

  useEffect(() => {
    if (isMobile || touch) return;
    // After the menu has rendered (and the key that opened it is done).
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [isMobile, touch]);

  /** Back to where the focus was, or nowhere (not left in a closing menu). */
  const restoreFocus = () => {
    const to = returnTo.current;
    if (to instanceof HTMLElement && to !== document.body && to.isConnected) to.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const pick = (tagId: string) => {
    if (closesOnPick) restoreFocus();
    onPick(tagId);
  };

  const create = () => {
    const name = query.trim();
    if (!name || createTag.isPending) return;
    createTag.mutate(
      { name },
      {
        onSuccess: (tag) => pick(tag.id),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const choose = (index: number) => {
    if (index < shown.length) pick(shown[index].id);
    else if (canCreate) create();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      restoreFocus();
      onClose();
      return;
    }
    // The rest only in the field (Tab to a row's own button and Enter presses that).
    if (e.target !== inputRef.current) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      if (count === 0) return;
      setActive(e.key === "ArrowDown" ? (highlighted + 1) % count : (highlighted - 1 + count) % count);
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (count > 0) choose(highlighted);
    }
  };

  const row = cn(
    "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70",
    itemClassName,
  );
  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <div onKeyDown={onKeyDown}>
      <div className="px-2 pb-1 pt-0.5">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={count > 0 ? optionId(highlighted) : undefined}
          aria-label={t("filterLabel")}
          placeholder={t("filterPlaceholder")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          autoComplete="off"
          spellCheck={false}
          className="h-7 w-full rounded-sm border border-input bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>
      <div id={listId} role="listbox" aria-label={t("tags")} className="max-h-72 overflow-y-auto">
        {tags.length === 0 && !canCreate && (
          <span className="block px-3 py-1.5 text-sm text-muted-foreground">{emptyLabel}</span>
        )}
        {tags.length > 0 && count === 0 && elsewhere === 0 && (
          <span className="block px-3 py-1.5 text-sm text-muted-foreground">{t("noMatches")}</span>
        )}
        {shown.map((tag, i) => {
          const isApplied = applied?.has(tag.id) ?? false;
          return (
            <div key={tag.id} className="flex items-center">
              <button
                id={optionId(i)}
                type="button"
                role="option"
                aria-selected={i === highlighted}
                aria-checked={applied ? isApplied : undefined}
                tabIndex={-1}
                onClick={() => pick(tag.id)}
                onMouseMove={() => i !== highlighted && setActive(i)}
                className={cn(row, "min-w-0 flex-1", i === highlighted && "bg-accent")}
              >
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                {isApplied && <Check className="size-3.5 shrink-0 text-primary" />}
              </button>
              {trailing?.(tag)}
            </div>
          );
        })}
        {canCreate && (
          <button
            id={optionId(shown.length)}
            type="button"
            role="option"
            aria-selected={highlighted === shown.length}
            tabIndex={-1}
            disabled={createTag.isPending}
            onClick={create}
            onMouseMove={() => highlighted !== shown.length && setActive(shown.length)}
            className={cn(row, "disabled:opacity-50", highlighted === shown.length && "bg-accent")}
          >
            <Plus className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("createNamed", { name: query.trim() })}</span>
          </button>
        )}
        {elsewhere > 0 && (
          <span className="block px-3 py-1.5 text-xs text-muted-foreground" data-testid="tags-elsewhere">
            {t("moreElsewhere", { count: elsewhere })}
          </span>
        )}
      </div>
    </div>
  );
}
