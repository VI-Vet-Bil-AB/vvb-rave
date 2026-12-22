"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/AlertDialog";
import { CalendarShareDialog } from "@/components/calendar/CalendarShareDialog";
import { LinkRow, ShareDialog as FileShareDialog } from "@/components/files/ShareDialog";
import { useOwnCalendarList, useStopSharingCalendar } from "@/hooks/useOwnCalendars";
import type { SharingItem, SharingOverview } from "@/hooks/useSharing";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { useLevelLabel } from "@/components/sharing/ShareDialog";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsSection } from "../SettingsUi";
import { ItemRow, KIND_ORDER, KindGroup, ofKind, useItemName } from "./parts";
import { BoardPeople, OpenBoard, useBoardSub } from "./SharedWithMe";

/** How many people a row names before "and N more". */
const NAMED = 3;

/**
 * Settings → Sharing, *What I share*: the user's calendars with members,
 * boards they own or manage, Files items shared with people, and their
 * public links. Shared mailboxes are an administrator's (Administration → Users).
 */
export function WhatIShare({ overview }: { overview: SharingOverview }) {
  const t = useTranslations("settings.sharing");
  const items = overview.by_me;
  return (
    <>
      <SettingsSection id="setting-what-i-share" title={t("byMe")} description={t("byMeHint")}>
        {items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="what-i-share-empty">
            {t("byMeEmpty")}
          </p>
        ) : (
          KIND_ORDER.map((kind) => {
            const rows = ofKind(items, kind);
            if (rows.length === 0) return null;
            return (
              <KindGroup key={kind} kind={kind}>
                {rows.map((item) => (
                  <ByMeRow key={`${item.kind}:${item.id}`} item={item} />
                ))}
              </KindGroup>
            );
          })
        )}
      </SettingsSection>
      {overview.public_links && (
        <SettingsSection id="setting-public-links" title={t("links")} description={t("linksHint")}>
          {overview.links.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t("linksEmpty")}</p>
          ) : (
            <ul className="divide-y divide-border px-4" data-testid="sharing-links">
              {overview.links.map((l) => (
                <LinkRow key={l.id} link={l} label={l.item?.name ?? t("linkGone")} />
              ))}
            </ul>
          )}
        </SettingsSection>
      )}
    </>
  );
}

function ByMeRow({ item }: { item: SharingItem }) {
  switch (item.kind) {
    case "calendar":
      return <CalendarRow item={item} />;
    case "board":
      return <BoardRow item={item} />;
    default:
      return <FilesRow item={item} />;
  }
}

/** Who has access: the first few with their levels, then how many more. */
function usePeopleLine(): (item: SharingItem) => string {
  const t = useTranslations("settings.sharing");
  const level = useLevelLabel();
  return (item) => {
    const people = item.people ?? [];
    const named = people.slice(0, NAMED).map((p) => t("personLevel", { who: p.who, level: level(p.level) }));
    const more = people.length - named.length;
    return more > 0 ? t("andMore", { people: named.join(", "), count: more }) : named.join(", ");
  };
}

function CalendarRow({ item }: { item: SharingItem }) {
  const t = useTranslations("settings.sharing");
  const name = useItemName()(item);
  const people = usePeopleLine();
  const confirm = useConfirm();
  const stop = useStopSharingCalendar();
  const calendar = useOwnCalendarList().find((c) => String(c.id) === item.id);
  const [managing, setManaging] = useState(false);
  const ask = async () => {
    const ok = await confirm({
      title: t("stopTitle", { name }),
      message: t("stopCalendarMessage", { count: item.people_count }),
      confirmLabel: t("stop"),
      destructive: true,
    });
    if (ok) stop.mutate(Number(item.id), { onError: (e: Error) => toast.error(errorMessage(e)) });
  };
  return (
    <ItemRow item={item} name={name} sub={people(item)} testId="what-i-share-row">
      {calendar && (
        <Button variant="outline" size="sm" onClick={() => setManaging(true)} aria-label={t("manageOf", { name })}>
          {t("manage")}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => void ask()} disabled={stop.isPending} aria-label={t("stopOf", { name })} data-testid="stop-sharing-calendar">
        {t("stop")}
      </Button>
      {managing && calendar && <CalendarShareDialog calendar={calendar} onClose={() => setManaging(false)} />}
    </ItemRow>
  );
}

function BoardRow({ item }: { item: SharingItem }) {
  const t = useTranslations("settings.sharing");
  const sub = useBoardSub();
  return (
    <ItemRow item={item} name={item.name} sub={sub(item)} testId="what-i-share-row">
      <BoardPeople id={item.id} label={t("peopleOf", { name: item.name })} />
      <OpenBoard id={item.id} />
    </ItemRow>
  );
}

function FilesRow({ item }: { item: SharingItem }) {
  const t = useTranslations("settings.sharing");
  const people = usePeopleLine();
  const [managing, setManaging] = useState(false);
  return (
    <ItemRow item={item} name={item.name} sub={people(item)} testId="what-i-share-row">
      <Button variant="outline" size="sm" onClick={() => setManaging(true)} aria-label={t("manageOf", { name: item.name })}>
        {t("manage")}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => useUiStore.getState().setFilesPlace("sharing", true)}>
        {t("openInFiles")}
      </Button>
      {managing && <FileShareDialog item={{ id: Number(item.id), name: item.name }} onClose={() => setManaging(false)} />}
    </ItemRow>
  );
}
