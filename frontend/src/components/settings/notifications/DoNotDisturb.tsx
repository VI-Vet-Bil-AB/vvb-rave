"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { DateTimeField } from "@/components/shared/DateTimeField";
import type { DoNotDisturb as DoNotDisturbPrefs, DoNotDisturbChange, NotificationPreferences } from "@/hooks/useNotificationPreferences";
import { useUpdateNotificationPreferences } from "@/hooks/useNotificationPreferences";
import { browserTimeZone, forgetLocalQuietHours, isMutedForAWhile, isOvernight, localQuietHours } from "@/lib/doNotDisturb";
import { snoozeUntil } from "@/lib/chatNotify";
import { useMutedUntilLabel } from "@/components/chat/RoomNotifyMenu";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { fieldLabelClass, SettingsRow, SettingsSection } from "../SettingsUi";

const DEFAULT: DoNotDisturbPrefs = { on: false, start: "22:00", end: "08:00" };

/**
 * Do not disturb, kept on the server for every device: on or off between two
 * times, and "Mute everything for a while" (1 hour, until tomorrow 08:00).
 * Reminders and notices of new access to the account still come. Quiet hours
 * this browser kept before are brought over once (and said so).
 */
export function DoNotDisturb({ prefs }: { prefs: NotificationPreferences }) {
  const t = useTranslations("settings.notifications");
  const tc = useTranslations("chat");
  const untilLabel = useMutedUntilLabel();
  const update = useUpdateNotificationPreferences();
  const dnd = prefs.dnd ?? DEFAULT;
  const save = (change: DoNotDisturbChange) =>
    update.mutate({ dnd: { ...change, tz: browserTimeZone() } }, { onError: (e) => toast.error(t("updateFailed", { error: e.message })) });

  // Once: quiet hours set in this browser before they moved to the server.
  const imported = useRef(false);
  useEffect(() => {
    if (imported.current || !prefs.dnd) return;
    imported.current = true;
    const local = localQuietHours();
    if (!local) return;
    if (prefs.dnd_saved) {
      // Already set for every device: the old local copy goes.
      forgetLocalQuietHours();
      return;
    }
    update.mutate(
      { dnd: { on: true, start: local.start, end: local.end, tz: browserTimeZone() } },
      {
        onSuccess: () => {
          forgetLocalQuietHours();
          toast(t("doNotDisturbImported"));
        },
      },
    );
  }, [prefs.dnd, prefs.dnd_saved, update, t]);

  return (
    <SettingsSection id="setting-do-not-disturb" title={t("doNotDisturb")} description={t("doNotDisturbDescription")}>
      <SettingsRow label={t("doNotDisturb")} description={t("doNotDisturbRow")}>
        <Switch aria-label={t("doNotDisturb")} checked={dnd.on} onChange={(v) => save({ on: v })} disabled={!prefs.dnd} />
      </SettingsRow>
      {dnd.on && (
        <div className="flex flex-wrap items-end gap-4 p-4">
          <div className="flex min-w-32 flex-1 flex-col gap-1">
            <label className={fieldLabelClass}>{t("from")}</label>
            <DateTimeField timeOnly ariaLabel={t("from")} value={dnd.start} onChange={(v) => save({ start: v })} />
          </div>
          <div className="flex min-w-32 flex-1 flex-col gap-1">
            <label className={fieldLabelClass}>{t("to")}</label>
            <DateTimeField timeOnly ariaLabel={t("to")} value={dnd.end} onChange={(v) => save({ end: v })} />
          </div>
          <p className="pb-2 text-xs text-muted-foreground">{isOvernight(dnd) ? t("overnight") : t("sameDay")}</p>
        </div>
      )}
      <SettingsRow
        id="setting-mute-everything"
        label={t("muteEverything")}
        description={isMutedForAWhile(dnd) ? untilLabel(dnd.until ?? 0) : t("muteEverythingDescription")}
      >
        {isMutedForAWhile(dnd) ? (
          <Button variant="outline" size="sm" data-testid="dnd-unmute-now" onClick={() => save({ until: 0 })}>
            {tc("unmuteNow")}
          </Button>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            {(["hour", "morning"] as const).map((p) => (
              <Button key={p} variant="outline" size="sm" data-testid={`dnd-mute-${p}`} disabled={!prefs.dnd} onClick={() => save({ until: snoozeUntil(p) })}>
                {tc(`muteFor.${p}`)}
              </Button>
            ))}
          </div>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
