"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useChatBridges, useChatRooms } from "@/hooks/useChat";
import { useNotificationPreferences, useUpdateNotificationPreferences } from "@/hooks/useNotificationPreferences";
import { useSetRoomNotify } from "@/hooks/useChatNotify";
import { networkName, roomTitle } from "@/lib/chat";
import { roomNotify } from "@/lib/chatBadge";
import { isSnoozed, mutedRooms } from "@/lib/chatNotify";
import { useTranslations } from "@/lib/i18n";
import { RoomAvatar } from "@/components/chat/RoomList";
import { useMutedUntilLabel } from "@/components/chat/RoomNotifyMenu";
import { SettingsBlock, SettingsRow } from "../SettingsUi";
import { KindBlock, SourceSwitch } from "./KindBlock";

/**
 * Chat on Settings → Notifications: on or off, per network (the bridges'
 * networks, and Matrix for rooms not bridged) and per sign-in on a network,
 * and the chats with notifications of their own. Never for the user's own
 * messages, muted chats or the chat open in front.
 */
export function ChatNotifications({ bridgesAvailable }: { bridgesAvailable: boolean }) {
  const t = useTranslations("settings.chat");
  const tn = useTranslations("settings.notifications");
  const { data: prefs } = useNotificationPreferences();
  const update = useUpdateNotificationPreferences();
  const bridges = useChatBridges(bridgesAvailable);
  if (!prefs) return null;
  const on = prefs.chat_enabled ?? true;
  const muted = prefs.chat_muted_networks ?? [];
  const mutedLogins = prefs.chat_muted_logins ?? [];
  const bridged = [...new Set((bridges.data?.bridges ?? []).map((b) => String(b.network ?? b.id).toLowerCase()))];
  const networks = bridged.length > 0 ? [...bridged, "matrix"] : [];
  // Each network's logins (two Slack workspaces, two WhatsApp numbers), each with its own switch.
  const loginsOf = (network: string) =>
    (bridges.data?.bridges ?? [])
      .filter((b) => String(b.network ?? b.id).toLowerCase() === network)
      .flatMap((b) => b.logins ?? [])
      .map((l) => ({ ...l, key: (l.mute_key ?? `${network}:${l.id}`).toLowerCase() }));
  const save = (data: { chat_enabled?: boolean; chat_muted_networks?: string[]; chat_muted_logins?: string[] }) =>
    update.mutate(data, { onError: (err) => toast.error(t("notifySaveFailed", { error: err.message })) });
  const setNetwork = (network: string, notify: boolean) =>
    save({ chat_muted_networks: notify ? muted.filter((n) => n !== network) : [...muted, network] });
  const setLogin = (key: string, notify: boolean) =>
    save({ chat_muted_logins: notify ? mutedLogins.filter((k) => k !== key) : [...mutedLogins, key] });

  return (
    <KindBlock
      id="setting-chat-notifications"
      label={tn("rows.chat")}
      description={tn("rows.chatDescription")}
      on={on}
      onChange={(v) => save({ chat_enabled: v })}
      disabled={update.isPending}
    >
      {networks.map((n) => {
        const label = n === "matrix" ? t("notifyOtherRooms") : networkName(n);
        const networkOn = !muted.includes(n);
        return (
          <div key={n} data-testid="chat-notify-network">
            <SettingsRow label={label} className="py-3 pl-8">
              <SourceSwitch label={t("notifyNetwork", { network: label })} on={networkOn} onChange={(v) => setNetwork(n, v)} disabled={!on || update.isPending} />
            </SettingsRow>
            {loginsOf(n).map((l) => (
              <SettingsRow key={l.key} label={<span className="font-normal">{l.name}</span>} className="py-2 pl-14">
                <SourceSwitch
                  label={t("notifyLogin", { name: l.name, network: label })}
                  on={!mutedLogins.includes(l.key)}
                  onChange={(v) => setLogin(l.key, v)}
                  disabled={!on || !networkOn || update.isPending}
                />
              </SettingsRow>
            ))}
          </div>
        );
      })}
      <MutedChats />
    </KindBlock>
  );
}

/**
 * The chats with notifications of their own (set from a chat's menu):
 * mentions and replies only, muted, or muted for a while; each with how, and
 * Unmute (a chat muted for a while goes back to what it was, the others to
 * every message).
 */
function MutedChats() {
  const t = useTranslations("settings.chat");
  const tc = useTranslations("chat");
  const rooms = useChatRooms();
  const set = useSetRoomNotify();
  const untilLabel = useMutedUntilLabel();
  const list = mutedRooms(rooms.data?.rooms ?? []);
  return (
    <SettingsBlock id="setting-muted-chats" label={`${t("mutedTitle")} (${list.length})`} description={t("mutedDescription")}>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="chat-muted-empty">
          {t("mutedNone")}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border" data-testid="chat-muted-list">
          {list.map((r) => {
            const snoozed = isSnoozed(r);
            const how = snoozed && r.snoozed_until ? untilLabel(r.snoozed_until) : roomNotify(r) === "mentions" ? tc("notifyMentions") : tc("notifyOff");
            return (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2" data-testid="chat-muted-room">
                <RoomAvatar room={r} className="size-8" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{roomTitle(r)}</div>
                  <div className="text-xs text-muted-foreground">{how}</div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={set.isPending && set.variables?.room === r.id}
                  aria-label={t("unmuteNamed", { name: roomTitle(r) })}
                  onClick={() =>
                    set.mutate(
                      { room: r.id, change: snoozed ? { unsnooze: true } : { level: "all" } },
                      { onError: (err) => toast.error(tc("notifyFailed", { error: err.message })) },
                    )
                  }
                >
                  {t("unmute")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsBlock>
  );
}
