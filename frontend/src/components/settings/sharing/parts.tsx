"use client";

import type { ReactNode } from "react";
import { CalendarDays, FileText, Folder, Inbox, SquareKanban } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import type { ShareKind } from "@/lib/sharing";
import type { SharingItem } from "@/hooks/useSharing";

/** The order kinds are listed in, in both sections. */
export const KIND_ORDER: ShareKind[] = ["mailbox", "calendar", "board", "files"];

/** Items of one kind, in the overview's order. */
export function ofKind(items: SharingItem[], kind: ShareKind): SharingItem[] {
  return items.filter((i) => i.kind === kind);
}

export function KindIcon({ item }: { item: Pick<SharingItem, "kind" | "place"> }) {
  const cls = "size-4 shrink-0 text-muted-foreground";
  switch (item.kind) {
    case "mailbox":
      return <Inbox className={cls} aria-hidden />;
    case "calendar":
      return <CalendarDays className={cls} aria-hidden />;
    case "board":
      return <SquareKanban className={cls} aria-hidden />;
    default:
      return item.place === "folder" ? <Folder className={cls} aria-hidden /> : <FileText className={cls} aria-hidden />;
  }
}

/** A group of rows of one kind, under the kind's name. */
export function KindGroup({ kind, children }: { kind: ShareKind; children: ReactNode }) {
  const t = useTranslations("settings.sharing.kinds");
  const id = `sharing-group-${kind}`;
  return (
    <div role="group" aria-labelledby={id}>
      <h4 id={id} className="px-4 pt-3 text-xs font-medium text-muted-foreground">
        {t(kind)}
      </h4>
      <ul className="divide-y divide-border">{children}</ul>
    </div>
  );
}

/** One shared thing: its icon, name, a line about it, and its actions. */
export function ItemRow({
  item,
  name,
  sub,
  testId,
  children,
}: {
  item: Pick<SharingItem, "kind" | "place" | "available">;
  name: string;
  sub?: ReactNode;
  testId: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3" data-testid={testId} data-kind={item.kind}>
      <KindIcon item={item} />
      <div className="min-w-40 flex-1 basis-40">
        <div className={item.available ? "truncate text-sm font-medium" : "truncate text-sm font-medium text-muted-foreground"}>{name}</div>
        {sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-1.5">{children}</div>}
    </li>
  );
}

/** An item's name, with the app's name for an unnamed default calendar. */
export function useItemName(): (item: SharingItem) => string {
  const tq = useTranslations("calendar.quickList");
  const ts = useTranslations("calendar.sharing");
  return (item) => {
    if (item.name || item.kind !== "calendar") return item.name;
    if (!item.owner) return tq("raveCalendar");
    return item.raw_level === "freebusy" ? ts("availability") : ts("ownersDefault");
  };
}
