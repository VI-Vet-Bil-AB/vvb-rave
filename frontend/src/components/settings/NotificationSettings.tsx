"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { useNotificationPreferences, useUpdateNotificationPreferences } from "@/hooks/useNotificationPreferences";
import { chatIsOn, useChatState } from "@/hooks/useChat";
import { Switch } from "@/components/ui/switch";
import { useTranslations } from "@/lib/i18n";
import { isNativeApp } from "@/lib/nativeBridge";
import { SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { ThisDevice } from "./notifications/ThisDevice";
import { PushDevices } from "./notifications/PushDevices";
import { DoNotDisturb } from "./notifications/DoNotDisturb";
import { MailNotifications } from "./notifications/MailNotifications";
import { ChatNotifications } from "./notifications/ChatNotifications";
import { AccountNotices, BoardNotifications, ReminderNotifications } from "./notifications/OtherNotifications";

/**
 * Settings → Notifications: everything that notifies, in one place. This
 * device and test; the devices that get them; sound and pictures; Do not
 * disturb; then what notifies you, a block per kind with its sources (mail's
 * folders and muted conversations, chat's networks, sign-ins and chats with
 * their own setting, reminders, each shared board, account notices). The
 * menus of a chat, a conversation and a board lead here.
 */
export function NotificationSettings() {
  const { data: prefs, isLoading } = useNotificationPreferences();
  const updatePrefs = useUpdateNotificationPreferences();
  const { data: chat } = useChatState();
  const t = useTranslations("settings.notifications");

  const handleToggle = useCallback(
    (field: "sound" | "pictures", value: boolean) => {
      updatePrefs.mutate({ [field]: value }, { onError: (e) => toast.error(t("updateFailed", { error: e.message })) });
    },
    [updatePrefs, t],
  );

  if (isLoading) return <SettingsLoading label={t("loading")} />;
  if (!prefs) return null;

  const inApp = isNativeApp();
  const hasChat = chatIsOn(chat);

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <ThisDevice />
      <PushDevices />

      <SettingsSection title={t("sections.soundPictures")}>
        {inApp ? (
          <SettingsRow id="setting-notification-sound" label={t("soundApp")} description={t("soundAppDescription")} />
        ) : (
          <SettingsRow id="setting-notification-sound" label={t("sound")} description={t("soundOn")}>
            <Switch aria-label={t("sound")} checked={prefs.sound} onChange={(v) => handleToggle("sound", v)} />
          </SettingsRow>
        )}
        <SettingsRow id="setting-notification-pictures" label={t("pictures")} description={t("picturesDescription")}>
          <Switch aria-label={t("pictures")} checked={prefs.pictures !== false} onChange={(v) => handleToggle("pictures", v)} />
        </SettingsRow>
      </SettingsSection>

      <DoNotDisturb prefs={prefs} />

      <SettingsSection title={t("sections.kinds")} description={t("sections.kindsDescription")} card={false}>
        <div className="space-y-4">
          <MailNotifications prefs={prefs} />
          {hasChat && <ChatNotifications bridgesAvailable={!!chat?.connected && !!chat?.bridges_available} />}
          <ReminderNotifications prefs={prefs} />
          {hasChat && <BoardNotifications prefs={prefs} />}
          <AccountNotices prefs={prefs} />
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
