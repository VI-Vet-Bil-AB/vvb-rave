"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PointMenu, type PointMenuItem } from "@/components/shared/PointMenu";
import { cn } from "@/lib/utils";

/**
 * How an account is doing, as its row says it: a dot (green fine, yellow
 * needs a look, red broken, grey switched off) and a few words ("Checked 1
 * min ago", "Connected", "Needs signing in again").
 */
export type RowTone = "ok" | "attention" | "broken" | "off";
export interface RowStatus {
  tone: RowTone;
  text: string;
}

/** Rows that need the user come first in the list. */
export const needsAttention = (tone: RowTone | undefined) => tone === "broken" || tone === "attention";

const DOT: Record<RowTone, string> = {
  ok: "bg-green-500",
  attention: "bg-amber-500",
  broken: "bg-destructive",
  off: "bg-muted-foreground/40",
};

/** The ⋯ button of a row and its menu (the shared PointMenu), its items labelled. */
export function RowMenu({ label, items }: { label: string; items: PointMenuItem[] }) {
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; from: HTMLElement } | null>(null);
  if (items.length === 0) return null;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        data-testid="row-menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ at: { x: r.right - 220, y: r.bottom + 4 }, from: e.currentTarget });
        }}
      >
        <MoreHorizontal className="size-4" />
      </Button>
      {menu && <PointMenu at={menu.at} items={items} label={label} onClose={() => setMenu(null)} returnFocus={menu.from} testId="row-menu-items" />}
    </>
  );
}

/**
 * One account as a compact row, collapsed until opened. Line 1: the service
 * or the name the user gave the account, in bold, then who it is
 * ("WhatsApp · +46 70 123 45 67", "Work · alice@example.com"); the name is
 * the disclosure button (inside the heading, with aria-expanded and
 * aria-controls). Line 2: the chips for what it brings, a status dot and a
 * few words. On the right one main action and a ⋯ menu with the rest. The
 * details are only drawn when open; `panel` (signing in, removing) shows
 * open or not.
 */
export function CardShell({
  id,
  cardKey,
  label,
  open,
  onToggle,
  avatar,
  name,
  identity,
  chips,
  status,
  action,
  menu,
  menuLabel,
  panel,
  children,
}: {
  /** The element id (search results point at it); default `account-card-<key>`. */
  id?: string;
  cardKey: string;
  label: string;
  open: boolean;
  onToggle: () => void;
  /** 40 px: the provider's or network's logo, or an icon. */
  avatar: ReactNode;
  /** The service, or the user's own name for the account (bold). */
  name: ReactNode;
  /** Who it is on that service (muted): an address, a number, a workspace's user. */
  identity?: ReactNode;
  chips?: ReactNode;
  status?: RowStatus;
  /** The one visible action (Edit, Open chats, Sign in again). */
  action?: ReactNode;
  /** The rest, in the ⋯ menu. */
  menu?: PointMenuItem[];
  /** The ⋯ button's name ("More for Work"). */
  menuLabel?: string;
  panel?: ReactNode;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    <article
      id={id ?? `account-card-${cardKey}`}
      className="scroll-mt-6 overflow-hidden rounded-xl border border-border bg-card/40 shadow-sm"
      data-testid="account-card"
      data-open={open}
      data-tone={status?.tone}
      aria-label={label}
    >
      <header className="flex items-center gap-3 px-4 py-3">
        <span className="flex size-10 shrink-0 items-center justify-center" data-testid="row-avatar">
          {avatar}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
              className="-mx-1 flex max-w-full items-center gap-1 rounded px-1 text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="min-w-0 truncate" data-testid="row-line1">
                <span className="font-semibold" data-testid="row-name">
                  {name}
                </span>
                {identity && (
                  <span className="text-muted-foreground">
                    {" · "}
                    <span data-testid="row-identity">{identity}</span>
                  </span>
                )}
              </span>
              <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
            </button>
          </h3>
          {(chips || status) && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="row-line2">
              {chips}
              {status && (
                <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" data-testid="row-status" data-tone={status.tone}>
                  <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[status.tone])} />
                  <span className={cn("truncate", status.tone === "broken" && "font-medium text-destructive")}>{status.text}</span>
                </span>
              )}
            </div>
          )}
        </div>
        {(action || (menu && menu.length > 0)) && (
          <div className="flex shrink-0 items-center gap-1" data-testid="row-actions">
            {action}
            {menu && <RowMenu label={menuLabel ?? label} items={menu} />}
          </div>
        )}
      </header>
      {panel}
      <div id={bodyId} hidden={!open} data-testid="card-body">
        {open && children}
      </div>
    </article>
  );
}

/** A service chip in a card's summary: Receiving, Sending, Calendar; red for a problem. */
export function ServiceChip({ tone, children }: { tone: "ok" | "error" | "muted"; children: ReactNode }) {
  return (
    <span
      data-testid="service-chip"
      data-tone={tone}
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium",
        tone === "ok" && "bg-green-500/10 text-green-700 dark:text-green-400",
        tone === "error" && "bg-destructive/10 text-destructive",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** What an account brings, as a chip on its card. */
export type AccountPart = "mail" | "calendar" | "contacts" | "tasks" | "chat" | "photos";

/**
 * Open a card (when closed) and bring one of its parts into view, its switch
 * focused: a part's chip leads to where it is turned on or off.
 */
export function revealPart(cardId: string, part: AccountPart) {
  const card = document.getElementById(cardId);
  if (!card) return;
  const toggle = card.querySelector<HTMLButtonElement>("h3 button[aria-expanded]");
  if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
  requestAnimationFrame(() => {
    const row = card.querySelector<HTMLElement>(`[data-part="${part}"]`);
    if (!row) return;
    row.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    row.querySelector<HTMLElement>('[role="switch"], button, input')?.focus({ preventScroll: true });
  });
}

/**
 * A part of an account (Mail, Calendar, Contacts…) on its card: green when
 * on, red for a problem, grey when the account could have it but does not.
 * With `onClick` it is a button that leads to the part (`revealPart`).
 */
export function PartChip({
  part,
  label,
  tone,
  title,
  onClick,
}: {
  part: AccountPart;
  label: string;
  tone: "ok" | "error" | "muted";
  /** What it says beyond its name ("Receiving and sending", "Off"), also read by screen readers. */
  title?: string;
  onClick?: () => void;
}) {
  const full = title ? `${label}: ${title}` : label;
  const chip = (
    <ServiceChip tone={tone}>
      <span data-part-chip={part}>{label}</span>
    </ServiceChip>
  );
  if (!onClick) {
    return (
      <span title={title} className="inline-flex">
        {chip}
      </span>
    );
  }
  return (
    <button type="button" className="inline-flex rounded-full focus-visible:outline-2 focus-visible:outline-ring" title={full} aria-label={full} onClick={onClick}>
      {chip}
    </button>
  );
}
