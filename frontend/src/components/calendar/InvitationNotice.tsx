"use client";

import { Mail } from "lucide-react";
import { useSchedulingInfo } from "@/hooks/useCalendar";
import { useTranslations } from "@/lib/i18n";

/** Which calendar the event is (or goes) in, for who mails its guests. */
export type SchedulingTarget = { calendar?: number | null; caldav?: number; shared?: boolean } | null;

/**
 * Under the guests of an event in a calendar Rave sends invitations for
 * (its own, a CalDAV one whose server does not): "Rave will email
 * invitations to 3 guests from alice@example.com", with a box to leave
 * this change unsent. Nothing for calendars whose server tells the guests.
 */
export function InvitationNotice({
  target,
  guests,
  editing,
  send,
  onSendChange,
}: {
  target: SchedulingTarget;
  /** The guests' addresses as typed. */
  guests: string[];
  editing: boolean;
  send: boolean;
  onSendChange: (send: boolean) => void;
}) {
  const t = useTranslations("calendar.invitations");
  const { data: info } = useSchedulingInfo(guests.length > 0 ? target : null);
  if (!info || info.by !== "rave" || guests.length === 0) return null;
  const from = info.from?.email ?? "";
  // The organizer among the guests is not mailed.
  const count = guests.filter((g) => g.toLowerCase() !== from.toLowerCase()).length;
  if (count === 0) return null;
  if (info.demo) {
    return (
      <p className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="invitation-notice">
        <Mail className="mt-0.5 size-3.5 shrink-0" />
        {t("demo")}
      </p>
    );
  }
  return (
    <div className="space-y-1 rounded-md bg-muted/50 p-2.5 text-xs" data-testid="invitation-notice">
      <p className="flex items-start gap-2 text-foreground">
        <Mail className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span>{send ? t(editing ? "noticeUpdate" : "notice", { count, from }) : t("notSending")}</span>
      </p>
      {count > info.limits.guests && <p className="text-destructive">{t("tooMany", { max: info.limits.guests })}</p>}
      <label className="flex items-center gap-2 pl-5 text-muted-foreground">
        <input
          type="checkbox"
          checked={send}
          onChange={(e) => onSendChange(e.target.checked)}
          className="size-3.5 accent-primary"
          data-testid="invitation-send"
        />
        {t("send")}
      </label>
    </div>
  );
}
