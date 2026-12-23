"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * The bar over the search row while items are selected, the same in My
 * files and for a share's recipient: Clear, how many are selected, *Select
 * all* while not all shown are, then the actions the caller allows
 * (`children`). It lies over the row (absolute), so the list does not move.
 */
export function SelectionBar({
  count,
  total,
  onClear,
  onSelectAll,
  narrow = false,
  className,
  testId = "files-selection-bar",
  children,
}: {
  count: number;
  /** Items shown (selectable). */
  total: number;
  onClear: () => void;
  onSelectAll: () => void;
  /** Narrow list (a phone, beside the preview pane): *Select all* tighter. */
  narrow?: boolean;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  const t = useTranslations("files");
  return (
    <div
      className={cn("absolute inset-0 z-10 flex items-center gap-1 overflow-hidden bg-[color-mix(in_oklab,var(--primary)_5%,var(--background))] px-2 sm:px-4", className)}
      role="toolbar"
      aria-label={t("selectionActions")}
      data-testid={testId}
    >
      <Button variant="ghost" size="icon-sm" aria-label={t("clearSelection")} onClick={onClear}>
        <X className="size-4" />
      </Button>
      <span className="mr-auto truncate text-sm font-medium">{t("selected", { count })}</span>
      {count < total && (
        <Button variant="ghost" size="sm" className={cn(narrow && "px-2")} onClick={onSelectAll} data-testid="selection-select-all">
          {t("selectAll")}
        </Button>
      )}
      {children}
    </div>
  );
}
