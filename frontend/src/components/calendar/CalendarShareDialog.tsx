"use client";

import { toast } from "sonner";
import { create } from "zustand";
import { AddPerson, MemberList, ShareDialog, useLevelLabel } from "@/components/sharing/ShareDialog";
import {
  useAddCalendarMember,
  useCalendarMembers,
  useCalendarShareLog,
  useRemoveCalendarMember,
  useSetCalendarMemberRole,
} from "@/hooks/useOwnCalendars";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { commonLevel, levelsFor, rawLevel } from "@/lib/sharing";
import type { CalendarShareLogEntry, OwnCalendar, ShareRole } from "@/types/calendar";

/** A stored role's name in the dialog (the common level's). */
function useRoleLabel(): (r: string | undefined) => string {
  const level = useLevelLabel();
  return (r) => level(commonLevel("calendar", r));
}

/**
 * Sharing one of the user's own calendars with other users of this Rave
 * (the shared ShareDialog): add someone (suggested from the people the
 * user shares with and their contacts; no user directory, so a login can
 * also be typed in full), give them Busy times only (no titles or details),
 * Can view or Can edit, change or remove at once; the Log tab lists who was
 * added, changed, removed or left.
 */
export function CalendarShareDialog({ calendar, onClose }: { calendar: OwnCalendar; onClose: () => void }) {
  const t = useTranslations("calendar.sharing");
  const tq = useTranslations("calendar.quickList");
  const name = calendar.name || tq("raveCalendar");
  return (
    <ShareDialog
      title={t("dialogTitle", { name })}
      onClose={onClose}
      testId="calendar-share-dialog"
      tabs={[
        { id: "members", label: t("membersTab"), body: () => null },
        { id: "log", label: t("logTab"), body: () => <Log calendar={calendar} /> },
      ]}
    >
      <Members calendar={calendar} />
    </ShareDialog>
  );
}

function Members({ calendar }: { calendar: OwnCalendar }) {
  const t = useTranslations("calendar.sharing");
  const { data: members, isLoading } = useCalendarMembers(calendar.id);
  const add = useAddCalendarMember();
  const setRole = useSetCalendarMemberRole();
  const remove = useRemoveCalendarMember();
  const failed = (err: Error) => toast.error(t("saveFailed", { error: errorMessage(err) }));
  const rows = (members ?? []).map((m) => ({ key: m.share, who: m.login, level: commonLevel("calendar", m.role) }));
  return (
    <div className="space-y-4">
      <AddPerson
        kind="calendar"
        source={{ type: "server" }}
        levels={levelsFor("calendar")}
        defaultLevel="view"
        exclude={rows.map((m) => m.who)}
        autoFocus
        notice={(level) => (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground" data-testid="share-notice">
            {level === "busy" ? t("noticeFreebusy") : t("notice")}
          </p>
        )}
        onAdd={(login, level) =>
          add.mutateAsync({ id: calendar.id, login, role: (rawLevel("calendar", level ?? "view") ?? "read") as ShareRole }).catch((e: Error) => {
            toast.error(t("addFailed", { error: errorMessage(e) }));
            throw e;
          })
        }
      />
      <div>
        <h3 className="mb-1 text-xs font-medium text-muted-foreground">{t("members")}</h3>
        <MemberList
          kind="calendar"
          members={rows}
          loading={isLoading}
          empty={t("noMembers")}
          levelsOf={() => levelsFor("calendar")}
          onChange={(m, level) => setRole.mutate({ id: calendar.id, share: m.key, role: rawLevel("calendar", level) as ShareRole }, { onError: failed })}
          onRemove={(m) => remove.mutate({ id: calendar.id, share: m.key }, { onError: failed })}
        />
      </div>
    </div>
  );
}

function Log({ calendar }: { calendar: OwnCalendar }) {
  const t = useTranslations("calendar.sharing");
  const { data: log, isLoading } = useCalendarShareLog(calendar.id);
  const role = useRoleLabel();
  const text = (e: CalendarShareLogEntry): string => {
    const d = logDetail(e.detail);
    switch (e.event) {
      case "added":
        return t("logAdded", { actor: e.actor, member: d.member ?? "", role: role(d.role) });
      case "role_changed":
        return t("logRoleChanged", { actor: e.actor, member: d.member ?? "", role: role(d.to) });
      case "removed":
        return t("logRemoved", { actor: e.actor, member: d.member ?? "" });
      case "left":
        return t("logLeft", { member: e.actor });
      case "user_deleted":
        return t("logUserDeleted", { member: d.member ?? e.actor });
      default:
        return `${e.actor}: ${e.event}`;
    }
  };
  if (isLoading) return null;
  if (!log || log.length === 0) return <p className="text-sm text-muted-foreground">{t("logEmpty")}</p>;
  return (
    <ul className="space-y-1.5" data-testid="share-log">
      {log.map((e, i) => (
        <li key={`${e.at}-${i}`} className="flex gap-3 text-sm">
          <time className="shrink-0 text-xs text-muted-foreground tabular-nums" dateTime={new Date(e.at * 1000).toISOString()}>
            {new Date(e.at * 1000).toLocaleString()}
          </time>
          <span className="min-w-0 flex-1">{text(e)}</span>
        </li>
      ))}
    </ul>
  );
}

/** A log entry's detail (`member=bob role=read`) as its fields. */
export function logDetail(detail: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (detail ?? "").split(" ")) {
    const eq = part.indexOf("=");
    if (eq > 0) out[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return out;
}

/**
 * Which own calendar's sharing is open: kept outside the quick list, which
 * lives in a popover that closes as the dialog opens.
 */
export const useCalendarShareEditor = create<{ sharing: OwnCalendar | null; open: (c: OwnCalendar) => void; close: () => void }>((set) => ({
  sharing: null,
  open: (sharing) => set({ sharing }),
  close: () => set({ sharing: null }),
}));

/** The share dialog of the calendar being shared (mounted once, in the calendar). */
export function CalendarShareHost() {
  const sharing = useCalendarShareEditor((s) => s.sharing);
  const close = useCalendarShareEditor((s) => s.close);
  if (!sharing) return null;
  return <CalendarShareDialog key={sharing.id} calendar={sharing} onClose={close} />;
}
