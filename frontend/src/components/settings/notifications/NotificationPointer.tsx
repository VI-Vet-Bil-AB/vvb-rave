"use client";

import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { SettingsRow, SettingsSection } from "../SettingsUi";
import { openNotificationSettings, type NotificationTarget } from "./openNotificationSettings";

/**
 * One row in another tab (Chat, Security, Calendars) saying that its
 * notifications are set under Notifications, with a way there, so each app's
 * tab still finds them.
 */
export function NotificationPointer({ id, what, target }: { id: string; what: "chat" | "devices" | "reminders"; target: NotificationTarget }) {
  const t = useTranslations("settings.notifications");
  const label = what === "chat" ? t("pointerChat") : what === "devices" ? t("pointerDevices") : t("pointerReminders");
  return (
    <SettingsSection title={t("title")}>
      <SettingsRow id={id} label={label}>
        <Button variant="outline" size="sm" onClick={() => openNotificationSettings(target)} data-testid={`${id}-link`}>
          <Bell className="size-4" />
          {t("pointerOpen")}
        </Button>
      </SettingsRow>
    </SettingsSection>
  );
}
