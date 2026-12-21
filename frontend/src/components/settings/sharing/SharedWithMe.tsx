"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/AlertDialog";
import { BoardSharingDialog } from "@/components/tasks/SharedBoard";
import { useAnswerInvite, useBoardInvites } from "@/hooks/useBoards";
import { useChatConnected } from "@/hooks/useChat";
import { useRemoveShare } from "@/hooks/useFileSharing";
import { useLeaveSharedCalendar } from "@/hooks/useOwnCalendars";
import type { SharingItem, SharingOverview } from "@/hooks/useSharing";
import { useTaskLists } from "@/hooks/useTasks";
import { errorMessage } from "@/lib/apiErrors";
import { formatDate } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { useLevelLabel } from "@/components/sharing/ShareDialog";
import { useUiStore } from "@/stores/useUiStore";
import type { BoardInvite } from "@/types/task";
import { SettingsSection } from "../SettingsUi";
import { ItemRow, KIND_ORDER, KindGroup, ofKind, useItemName } from "./parts";

/**
 * Settings → Sharing, *Shared with me*: shared mailboxes, calendars, boards
 * (invitations first) and Files others share with the user, each with Open
 * and, where the user can, a way to leave. Members cannot leave a shared
 * mailbox: an administrator takes them off.
 */
export function SharedWithMe({ overview }: { overview: SharingOverview }) {
  const t = useTranslations("settings.sharing");
  const chatOn = useChatConnected();
  const invites = useBoardInvites(chatOn).data?.invites ?? [];
  const items = overview.with_me;
  return (
    <SettingsSection id="setting-shared-with-me" title={t("withMe")} description={t("withMeHint")}>
      {items.length === 0 && invites.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground" data-testid="shared-with-me-empty">
          {t("withMeEmpty")}
        </p>
      ) : (
        KIND_ORDER.map((kind) => {
          const rows = ofKind(items, kind);
          const pending = kind === "board" ? invites : [];
          if (rows.length === 0 && pending.length === 0) return null;
          return (
            <KindGroup key={kind} kind={kind}>
              {pending.map((i) => (
                <InviteRow key={i.room} invite={i} />
              ))}
              {rows.map((item) => (
                <WithMeRow key={`${item.kind}:${item.id}`} item={item} />
              ))}
            </KindGroup>
          );
        })
      )}
    </SettingsSection>
  );
}

function WithMeRow({ item }: { item: SharingItem }) {
  switch (item.kind) {
    case "mailbox":
      return <MailboxRow item={item} />;
    case "calendar":
      return <CalendarRow item={item} />;
    case "board":
      return <BoardRow item={item} />;
    default:
      return <FilesRow item={item} />;
  }
}

function MailboxRow({ item }: { item: SharingItem }) {
  const t = useTranslations("settings.sharing");
  const level = useLevelLabel();
  const open = () => {
    const ui = useUiStore.getState();
    if (item.place) ui.setActiveFolder(item.place);
    ui.setViewMode("mail");
  };
  return (
    <ItemRow item={item} name={item.name} sub={[item.owner, level(item.level ?? null), t("askAdmin")].filter(Boolean).join(" · ")} testId="shared-with-me-row">
      <Button variant="outline" size="sm" onClick={open}>
        {t("open")}
      </Button>
    </ItemRow>
  );
}

function CalendarRow({ item }: { item: SharingItem }) {
  const t = useTranslations("settings.sharing");
  const ts = useTranslations("calendar.sharing");
  const level = useLevelLabel();
  const name = useItemName()(item);
  const confirm = useConfirm();
  const leave = useLeaveSharedCalendar();
  const owner = item.owner ?? "";
  const open = () => {
    const ui = useUiStore.getState();
    ui.setViewMode("calendar");
    ui.setCalendarFocus(`share:${item.id}`);
  };
  const ask = async () => {
    const ok = await confirm({ title: ts("leaveTitle", { name }), message: ts("leaveMessage", { owner }), confirmLabel: ts("leave"), destructive: true });
    if (ok) leave.mutate(item.id, { onError: (e: Error) => toast.error(ts("leaveFailed", { error: errorMessage(e) })) });
  };
  const sub = item.available ? `${owner} · ${level(item.level ?? null)}` : ts("unavailable", { owner });
  return (
    <ItemRow item={item} name={name} sub={sub} testId="shared-with-me-row">
      <Button variant="outline" size="sm" onClick={open}>
        {t("open")}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => void ask()} disabled={leave.isPending} aria-label={t("leaveOf", { name })}>
        {t("leave")}
      </Button>
    </ItemRow>
  );
}

function BoardRow({ item }: { item: SharingItem }) {
  const t = useTranslations("settings.sharing");
  const sub = useBoardSub();
  return (
    <ItemRow item={item} name={item.name} sub={sub(item)} testId="shared-with-me-row">
      <OpenBoard id={item.id} />
      <BoardPeople id={item.id} label={t("peopleOf", { name: item.name })} />
    </ItemRow>
  );
}

/** A board's line: the user's level and how many are on it. */
export function useBoardSub(): (item: SharingItem) => string {
  const t = useTranslations("settings.sharing");
  const level = useLevelLabel();
  return (item) => `${level(item.level ?? null)} · ${t("people", { count: item.people_count })}`;
}

/** Open a board in Tasks. */
export function OpenBoard({ id }: { id: string }) {
  const t = useTranslations("settings.sharing");
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        const ui = useUiStore.getState();
        ui.setTaskSelection(Number(id), null);
        ui.setViewMode("tasks");
      }}
    >
      {t("open")}
    </Button>
  );
}

/** People… on a board: its sharing dialog (members, levels, leaving). */
export function BoardPeople({ id, label }: { id: string; label: string }) {
  const t = useTranslations("settings.sharing");
  const [open, setOpen] = useState(false);
  const { data } = useTaskLists();
  const list = data?.lists.find((l) => String(l.id) === id);
  if (!list?.shared) return null;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={label} data-testid="sharing-board-people">
        {t("peopleButton")}
      </Button>
      {open && <BoardSharingDialog list={list} onClose={() => setOpen(false)} onLeft={() => setOpen(false)} />}
    </>
  );
}

function FilesRow({ item }: { item: SharingItem }) {
  const t = useTranslations("settings.sharing");
  const remove = useRemoveShare();
  const sub = [item.owner, item.created_at ? t("sharedOn", { date: formatDate(item.created_at * 1000) }) : null].filter(Boolean).join(" · ");
  return (
    <ItemRow item={item} name={item.name} sub={sub} testId="shared-with-me-row">
      <Button variant="outline" size="sm" onClick={() => useUiStore.getState().setFilesPlace("shared", true)}>
        {t("open")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={remove.isPending}
        aria-label={t("removeFromListOf", { name: item.name })}
        onClick={() => remove.mutate(item.id, { onError: (e) => toast.error(errorMessage(e)) })}
      >
        {t("removeFromList")}
      </Button>
    </ItemRow>
  );
}

function InviteRow({ invite }: { invite: BoardInvite }) {
  const t = useTranslations("settings.sharing");
  const answer = useAnswerInvite();
  const name = invite.name ?? t("unnamedBoard");
  const from = invite.inviter_name ?? invite.inviter;
  return (
    <ItemRow item={{ kind: "board", available: true }} name={name} sub={from ? t("invitedBy", { who: from }) : t("invited")} testId="board-invite-row">
      <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate({ room: invite.room, join: true })} aria-label={t("joinOf", { name })}>
        {t("join")}
      </Button>
      <Button variant="ghost" size="sm" disabled={answer.isPending} onClick={() => answer.mutate({ room: invite.room, join: false })} aria-label={t("declineOf", { name })}>
        {t("decline")}
      </Button>
    </ItemRow>
  );
}
