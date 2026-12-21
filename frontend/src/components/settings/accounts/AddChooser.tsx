"use client";

import type { ReactNode } from "react";
import { CalendarPlus, CalendarSync, Images, Inbox, Mail } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** The groups of the chooser, by what an account brings. */
export type ChoiceGroup = "mail" | "calendar" | "chat" | "photos" | "rave";

export interface AddChoice {
  id: string;
  group: ChoiceGroup;
  icon: ReactNode;
  label: string;
  /** What it brings, in a few words. */
  hint: string;
  onPick: () => void;
  /** Shown, but cannot be picked here (with why, in `hint`). */
  disabled?: boolean;
}

const GROUPS: ChoiceGroup[] = ["mail", "calendar", "chat", "photos", "rave"];

/** Icons for the choices that have no logo of their own. */
export const CHOICE_ICONS = {
  imap: <Mail className="size-5" />,
  caldav: <CalendarPlus className="size-5" />,
  subscription: <CalendarSync className="size-5" />,
  immich: <Images className="size-5" />,
  rave: <Inbox className="size-5" />,
} as const;

/**
 * "+ Add" on Settings → Accounts: one place to add any account, grouped by
 * what it brings (mail; calendar & contacts; chat; photos; another Rave
 * mailbox). A group with nothing to offer on this server is left out;
 * `notes` adds a line under a group (chat that is off, networks the server
 * has not set up).
 */
export function AddChooser({
  choices,
  notes,
  intro,
  onClose,
}: {
  choices: AddChoice[];
  notes?: Partial<Record<ChoiceGroup, ReactNode>>;
  /** A line on top (the demo saying it cannot connect anywhere). */
  intro?: ReactNode;
  onClose: () => void;
}) {
  const t = useTranslations("settings.accounts.chooser");
  return (
    <Dialog title={t("title")} description={t("description")} size="lg" onClose={onClose} testId="add-chooser">
      <div className="space-y-5">
        {intro}
        {GROUPS.map((g) => {
          const items = choices.filter((c) => c.group === g);
          const note = notes?.[g];
          if (items.length === 0 && !note) return null;
          return (
            <section key={g} aria-labelledby={`add-group-${g}`} data-testid="add-group" data-group={g} className="space-y-2">
              <h3 id={`add-group-${g}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t(`group.${g}` as "group.mail")}
              </h3>
              {items.length > 0 && (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {items.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        disabled={c.disabled}
                        data-testid="add-choice"
                        data-choice={c.id}
                        onClick={() => {
                          onClose();
                          c.onPick();
                        }}
                        className={cn(
                          "flex h-full w-full items-start gap-3 rounded-lg border border-border bg-card/40 p-3 text-left transition-colors",
                          c.disabled ? "cursor-not-allowed opacity-50" : "hover:border-primary/50 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring",
                        )}
                      >
                        <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                          {c.icon}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{c.label}</span>
                          <span className="block text-xs text-muted-foreground">{c.hint}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {note && <div className="text-xs text-muted-foreground">{note}</div>}
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}
