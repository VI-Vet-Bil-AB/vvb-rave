"use client";

import { DropdownMenu } from "radix-ui";
import { ArrowDownUp, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import type { FileSort } from "@/types/files";

const SORTS: FileSort[] = ["name", "modified", "size", "type", "date"];
const ITEM = "flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent";

/**
 * The order of a folder in the Files header, for the list and the grid
 * alike (the list's headers set the same): what to sort by, then
 * ascending or descending.
 */
export function SortMenu({ sort, order, onSort }: { sort: FileSort; order: "asc" | "desc"; onSort: (sort: FileSort, order: "asc" | "desc") => void }) {
  const t = useTranslations("files");
  const label = (s: FileSort) => (s === "date" ? t("sort.date") : t(`columns.${s}`));
  const mark = (on: boolean) => <Check className={on ? "size-4" : "size-4 opacity-0"} aria-hidden />;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("sort.button", { by: label(sort) })} title={t("sort.button", { by: label(sort) })} data-testid="files-sort">
          <ArrowDownUp className="size-4" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-44 rounded-md border border-border bg-popover p-1 shadow-md">
          <DropdownMenu.RadioGroup value={sort} onValueChange={(v) => onSort(v as FileSort, order)}>
            {SORTS.map((s) => (
              <DropdownMenu.RadioItem key={s} value={s} className={ITEM}>
                {mark(sort === s)}
                {label(s)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.RadioGroup value={order} onValueChange={(v) => onSort(sort, v as "asc" | "desc")}>
            <DropdownMenu.RadioItem value="asc" className={ITEM}>
              {mark(order === "asc")}
              {t("sort.asc")}
            </DropdownMenu.RadioItem>
            <DropdownMenu.RadioItem value="desc" className={ITEM}>
              {mark(order === "desc")}
              {t("sort.desc")}
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
