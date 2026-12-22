import { openSettingsTab } from "@/lib/crossView";
import { focusSettingsTarget } from "@/lib/settingsTarget";

/** The rows of Settings → Notifications that menus and other tabs lead to. */
export type NotificationTarget =
  | "setting-notifications"
  | "setting-muted-conversations"
  | "setting-chat-notifications"
  | "setting-muted-chats"
  | "setting-reminder-notifications"
  | "setting-board-notifications"
  | "setting-account-notices"
  | "setting-push-devices"
  | "setting-do-not-disturb";

/** Open Settings → Notifications at one of its rows (scrolled to and flashed). */
export function openNotificationSettings(target: NotificationTarget): void {
  openSettingsTab("notifications");
  focusSettingsTarget(target);
}
