"use client";

import { useRef } from "react";
import { Tag } from "lucide-react";
import { useElementWidth } from "@/hooks/useElementWidth";
import { useTranslations } from "@/lib/i18n";
import type { MessageTag } from "@/types/generated/MessageTag";

/** A chip's widest (its name is cut with … beyond) and the room the "+N" chip takes. */
export const CHIP_MAX = 112;
const CHIP_GAP = 4;
const MORE_W = 28;
/** Below this a row shows coloured dots instead of chips. */
export const DOTS_BELOW = 64;
const DOT_W = 10;

/** A chip's width for a name (icon and padding, about 6.5 px a letter at text-xs), at most CHIP_MAX. */
export function chipWidth(name: string): number {
  return Math.min(CHIP_MAX, Math.ceil(26 + name.length * 6.5));
}

/**
 * How a row's tags fit in `width` px: as many chips as fit (each cut to
 * CHIP_MAX) with "+N" for the rest, or, when even one chip does not fit,
 * as many dots. `width` null (not measured): every chip.
 */
export function fitTags(names: string[], width: number | null): { mode: "chips" | "dots"; shown: number } {
  if (width === null) return { mode: "chips", shown: names.length };
  if (width < DOTS_BELOW) return { mode: "dots", shown: Math.min(names.length, Math.max(1, Math.floor((width - (names.length > 1 ? MORE_W : 0)) / DOT_W))) };
  let used = 0;
  let shown = 0;
  for (const [i, name] of names.entries()) {
    const w = chipWidth(name) + (shown > 0 ? CHIP_GAP : 0);
    const rest = i < names.length - 1 ? MORE_W + CHIP_GAP : 0;
    if (used + w + rest > width) break;
    used += w;
    shown++;
  }
  // Not even the first one (beside "+N"): dots, rather than a chip cut to its icon.
  if (shown === 0) return fitTags(names, Math.min(width, DOTS_BELOW - 1));
  return { mode: "chips", shown };
}

/**
 * The tags on a row of the Files list, in the room left beside the name:
 * chips cut with … (the whole name as their title), "+N" for those that do
 * not fit (naming them), and only coloured dots when the room is small (a
 * narrow list, beside the preview pane).
 */
export function RowTags({ tags, onPick }: { tags: MessageTag[]; onPick?: (tag: MessageTag) => void }) {
  const t = useTranslations("files");
  const ref = useRef<HTMLSpanElement>(null);
  const width = useElementWidth(ref);
  if (tags.length === 0) return null;
  const { mode, shown } = fitTags(
    tags.map((x) => x.name),
    width,
  );
  const rest = tags.slice(shown);
  const more = rest.length > 0 && (
    <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs leading-5 text-muted-foreground" title={rest.map((x) => x.name).join(", ")} data-testid="row-tags-more">
      <span aria-hidden>+{rest.length}</span>
      <span className="sr-only">{t("moreTags", { count: rest.length, tags: rest.map((x) => x.name).join(", ") })}</span>
    </span>
  );
  return (
    <span ref={ref} className="flex min-w-6 flex-1 items-center justify-end gap-1 overflow-hidden" data-testid="row-tags" data-mode={mode}>
      {mode === "dots" ? (
        <span role="img" className="flex shrink-0 items-center gap-0.5" aria-label={tags.map((x) => x.name).join(", ")} title={tags.map((x) => x.name).join(", ")}>
          {tags.slice(0, shown).map((x) => (
            <span key={x.id} className="size-2 shrink-0 rounded-full" style={{ backgroundColor: x.color }} />
          ))}
          {rest.length > 0 && <span className="text-[10px] leading-none text-muted-foreground">+{rest.length}</span>}
        </span>
      ) : (
        <>
          {tags.slice(0, shown).map((x) => (
            <span key={x.id} className="inline-flex min-w-0 shrink items-center gap-1 rounded-full bg-muted px-1.5 text-xs leading-5 text-foreground" style={{ maxWidth: CHIP_MAX }} data-testid="row-tag">
              <Tag className="size-3 shrink-0" style={{ color: x.color }} aria-hidden />
              {onPick ? (
                <button
                  type="button"
                  className="min-w-0 truncate hover:underline"
                  title={t("filterTag", { tag: x.name })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPick(x);
                  }}
                >
                  {x.name}
                </button>
              ) : (
                <span className="min-w-0 truncate" title={x.name}>
                  {x.name}
                </span>
              )}
            </span>
          ))}
          {more}
        </>
      )}
    </span>
  );
}
