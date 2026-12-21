"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DemoLocked, LOCKED_CLASS, useDemo } from "@/components/shared/DemoLocked";
import { Switch } from "@/components/ui/switch";
import { chatIsOn, CHAT_ROOMS_KEY, CHAT_STATE_KEY, useChatBridges, useChatRooms, useChatState, useConnectChat, useDisconnectChat } from "@/hooks/useChat";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useNotificationPreferences, useUpdateNotificationPreferences } from "@/hooks/useNotificationPreferences";
import { networkName, roomTitle, type ChatLayoutPref, type ChatMediaRetention } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import { NetworkIcon } from "@/components/chat/NetworkIcon";
import { STACK_NETWORKS } from "@/components/settings/bridgeNetworks";
import { RoomAvatar } from "@/components/chat/RoomList";
import { useSnoozedUntilLabel } from "@/components/chat/RoomNotifyMenu";
import { useSetRoomNotify } from "@/hooks/useChatNotify";
import { roomNotify } from "@/lib/chatBadge";
import { isSnoozed, mutedRooms } from "@/lib/chatNotify";
import { NetworkBetaBadge } from "./BridgeLoginDialog";
import { bridgeNetwork, BridgeLoginHost, useBridgeLoginDialog, useChatAccounts } from "./accounts/ChatAccounts";
import { ChatKeepDeletedSetting } from "./ChatKeepDeleted";
import { ChatHistory } from "./ChatHistory";
import { ChatSearchIndexSetting } from "./ChatSearchIndex";
import { announceChatConnect, MatrixAccountSection } from "./MatrixAccount";
import { SegmentedControl, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { useSavePrefs } from "./useSavePrefs";
import { confirmDialog } from "@/components/shared/ConfirmDialog";
import { useUiStore } from "@/stores/useUiStore";

/**
 * Chat accounts moved to Settings → Accounts: this says so and links there.
 * An account that lost its login is listed with *Sign in again*, which opens
 * the same sign-in dialog as on Accounts.
 */
function ChatAccountsPointer() {
  const t = useTranslations("settings.chat");
  const { cards, loading, failed } = useChatAccounts();
  const openLogin = useBridgeLoginDialog((s) => s.open);
  const signedOut = cards.filter((c) => c.error && !c.bridge.error);
  return (
    <SettingsSection id="setting-chat-networks" title={t("accountsTitle")} description={t("accountsMoved")}>
      {loading && (
        <div className="p-4">
          <SettingsLoading label={t("loadingNetworks")} />
        </div>
      )}
      {failed && <p className="p-4 text-sm text-destructive">{t("loadFailed")}</p>}
      {signedOut.map(({ key, bridge, login }) => {
        const network = bridgeNetwork(bridge);
        return (
          <div key={key} className="flex flex-wrap items-center gap-3 p-4" data-testid="chat-signed-out" data-bridge={bridge.id}>
            <NetworkIcon network={network} className="size-7" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{login.name}</div>
              <div className="text-xs font-medium text-destructive">{t("stateSignedOut")}</div>
            </div>
            <Button size="sm" onClick={() => openLogin(bridge.id)} aria-label={t("signInAgainNamed", { name: login.name, network: networkName(network) })}>
              {t("signInAgain")}
            </Button>
          </div>
        );
      })}
      <div className="p-4">
        <Button variant="outline" size="sm" onClick={() => useUiStore.getState().setSettingsTab("accounts")} data-testid="chat-open-accounts">
          {t("openAccounts")}
        </Button>
      </div>
    </SettingsSection>
  );
}

/**
 * The networks Rave supports, shown where the connect list is not (chat off,
 * a server without bridges, the demo), so everyone can see what Rave reaches.
 */
function SupportedNetworks({ reason }: { reason: "off" | "none" | "demo" }) {
  const t = useTranslations("settings.chat");
  const note = reason === "demo" ? t("supportedDemo") : reason === "off" ? t("supportedOff") : t("supportedNone");
  return (
    <SettingsSection id="setting-chat-networks" title={t("networksTitle")} description={`${t("supported")} ${note}`}>
      <ul className="flex flex-wrap gap-x-5 gap-y-3 p-4" data-testid="chat-supported-networks">
        {[...STACK_NETWORKS, "matrix"].map((n) => (
          <li key={n} className="flex items-center gap-2 text-sm" data-network={n}>
            <NetworkIcon network={n} className="size-5 shrink-0" />
            {networkName(n)}
            <NetworkBetaBadge network={n} />
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

/**
 * How messages are laid out: per network (bubbles for phone networks, compact
 * for Slack and Matrix), or always one way; whether the others see the user
 * typing; whether status updates are listed; and how long opened media stay
 * in the server's cache.
 */
function LayoutSetting() {
  const t = useTranslations("settings.chat");
  const { data: prefs } = useDisplayPreferences();
  const save = useSavePrefs();
  const qc = useQueryClient();
  return (
    <SettingsSection>
      <SettingsRow id="setting-chat-layout" label={t("layout")} description={t("layoutDescription")}>
        <SegmentedControl<ChatLayoutPref>
          ariaLabel={t("layout")}
          value={prefs?.chat_layout ?? "auto"}
          options={[
            { value: "auto", label: t("layoutAuto") },
            { value: "bubbles", label: t("layoutBubbles") },
            { value: "compact", label: t("layoutCompact") },
          ]}
          onChange={(chat_layout) => save({ chat_layout })}
        />
      </SettingsRow>
      <SettingsRow id="setting-chat-typing" label={t("sendTyping")} description={t("sendTypingDescription")}>
        <Switch
          aria-label={t("sendTyping")}
          checked={prefs?.chat_send_typing !== false}
          onChange={(chat_send_typing) => save({ chat_send_typing })}
        />
      </SettingsRow>
      <SettingsRow id="setting-chat-status-updates" label={t("statusUpdates")} description={t("statusUpdatesDescription")}>
        <Switch
          aria-label={t("statusUpdates")}
          checked={prefs?.chat_status_updates === true}
          onChange={(chat_status_updates) => save({ chat_status_updates }, () => qc.invalidateQueries({ queryKey: CHAT_ROOMS_KEY }))}
        />
      </SettingsRow>
      <SettingsRow id="setting-chat-media-retention" label={t("mediaRetention")} description={t("mediaRetentionDescription")}>
        <SegmentedControl<ChatMediaRetention>
          ariaLabel={t("mediaRetention")}
          value={prefs?.chat_media_retention ?? "90"}
          options={[
            { value: "30", label: t("retention30") },
            { value: "90", label: t("retention90") },
            { value: "365", label: t("retention365") },
            { value: "forever", label: t("retentionForever") },
          ]}
          onChange={(chat_media_retention) => save({ chat_media_retention })}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * Push notifications for new chat messages: on or off, and per network (the
 * bridges' networks, and Matrix for rooms not bridged). Never for the user's
 * own messages, rooms muted in Matrix or the room open in front.
 */
function NotifySetting({ bridgesAvailable }: { bridgesAvailable: boolean }) {
  const t = useTranslations("settings.chat");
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
    <SettingsSection id="setting-chat-notifications" title={t("notifyTitle")} description={t("notifyDescription")}>
      <SettingsRow label={t("notify")} description={t("notifyRowDescription")}>
        <Switch aria-label={t("notify")} checked={on} onChange={(v) => save({ chat_enabled: v })} disabled={update.isPending} />
      </SettingsRow>
      {networks.map((n) => {
        const label = n === "matrix" ? t("notifyOtherRooms") : networkName(n);
        const networkOn = !muted.includes(n);
        return (
          <div key={n}>
            <SettingsRow label={label} className="py-3 pl-8">
              <Switch
                aria-label={t("notifyNetwork", { network: label })}
                checked={networkOn}
                onChange={(v) => setNetwork(n, v)}
                disabled={!on || update.isPending}
              />
            </SettingsRow>
            {loginsOf(n).map((l) => (
              <SettingsRow key={l.key} label={<span className="font-normal">{l.name}</span>} className="py-2 pl-14">
                <Switch
                  aria-label={t("notifyLogin", { name: l.name, network: label })}
                  checked={!mutedLogins.includes(l.key)}
                  onChange={(v) => setLogin(l.key, v)}
                  disabled={!on || !networkOn || update.isPending}
                />
              </SettingsRow>
            ))}
          </div>
        );
      })}
    </SettingsSection>
  );
}

/**
 * The chats muted one by one (a chat's menu): set to mentions only or off by
 * the user, or muted for a while; each with how, and a button to unmute it
 * (a muted-for-a-while chat goes back to what it was, the others to every
 * message).
 */
function MutedChats() {
  const t = useTranslations("settings.chat");
  const tc = useTranslations("chat");
  const rooms = useChatRooms();
  const set = useSetRoomNotify();
  const untilLabel = useSnoozedUntilLabel();
  const list = mutedRooms(rooms.data?.rooms ?? []);
  return (
    <SettingsSection id="setting-chat-muted" title={t("mutedTitle")} description={t("mutedDescription")}>
      {list.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground" data-testid="chat-muted-empty">
          {t("mutedNone")}
        </p>
      ) : (
        <ul className="divide-y divide-border" data-testid="chat-muted-list">
          {list.map((r) => {
            const snoozed = isSnoozed(r);
            const how = snoozed && r.snoozed_until ? untilLabel(r.snoozed_until) : roomNotify(r) === "mentions" ? tc("notifyMentions") : tc("notifyOff");
            return (
              <li key={r.id} className="flex items-center gap-3 px-4 py-2" data-testid="chat-muted-room">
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
    </SettingsSection>
  );
}

/**
 * Settings → Chat: turn chat on (Rave keeps the chats on this server) or off,
 * how messages are laid out, and connect accounts on other networks
 * (WhatsApp, Signal, ...) through the server's bridges.
 */
export function ChatSettings() {
  const t = useTranslations("settings.chat");
  const { data: state } = useChatState();
  const connect = useConnectChat();
  const disconnect = useDisconnectChat();
  // The demo's chat is shared: it cannot be turned off.
  const demo = useDemo();
  const qc = useQueryClient();
  // Back from a Matrix homeserver's sign-in page.
  useEffect(() => {
    if (announceChatConnect()) void qc.invalidateQueries({ queryKey: CHAT_STATE_KEY });
  }, [qc]);

  if (!state?.mode && !state?.server_chat_off) return null;
  const serverOff = !!state.server_chat_off;

  const turnOn = () =>
    connect.mutate(undefined, {
      onSuccess: () => toast.success(t("turnedOn")),
      onError: (err) => toast.error(t("turnOnFailed", { error: err.message })),
    });
  const turnOff = async () => {
    if (!(await confirmDialog({ message: t("confirmTurnOff"), confirmLabel: t("turnOff"), destructive: true }))) return;
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success(t("turnedOff")),
      onError: (err) => toast.error(t("turnOffFailed", { error: err.message })),
    });
  };

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      {serverOff && (
        <SettingsSection id="setting-chat">
          <SettingsRow label={t("serverOff")} description={t("serverOffDescription")} />
        </SettingsSection>
      )}
      {state.mode === "internal" && (
        <SettingsSection id="setting-chat">
          <SettingsRow
            label={state.connected ? t("onAs", { userId: state.user_id ?? "" }) : t("turnOnLabel")}
            description={t("storedHere")}
          >
            {state.connected && demo ? (
              <DemoLocked reason="lockedChat">
                {(locked) => (
                  <Button variant="outline" size="sm" className={LOCKED_CLASS} {...locked}>
                    {t("turnOff")}
                  </Button>
                )}
              </DemoLocked>
            ) : state.connected ? (
              <Button variant="outline" size="sm" onClick={() => void turnOff()} disabled={disconnect.isPending}>
                {t("turnOff")}
              </Button>
            ) : (
              <Button size="sm" onClick={turnOn} disabled={connect.isPending}>
                {t("turnOn")}
              </Button>
            )}
          </SettingsRow>
        </SettingsSection>
      )}
      {state.connected && state.bridges_available && !demo ? (
        <ChatAccountsPointer />
      ) : (
        !serverOff && <SupportedNetworks reason={demo ? "demo" : state.mode === "internal" && !state.connected ? "off" : "none"} />
      )}
      {!!state.mode && (state.external_available !== false || state.external) && <MatrixAccountSection account={state.external ?? null} />}
      {chatIsOn(state) && <LayoutSetting />}
      {chatIsOn(state) && <NotifySetting bridgesAvailable={state.connected && state.bridges_available} />}
      {!demo && <ChatHistory />}
      {chatIsOn(state) && <ChatSearchIndexSetting />}
      {chatIsOn(state) && <ChatKeepDeletedSetting />}
      {chatIsOn(state) && <MutedChats />}
      <BridgeLoginHost />
    </SettingsPage>
  );
}
