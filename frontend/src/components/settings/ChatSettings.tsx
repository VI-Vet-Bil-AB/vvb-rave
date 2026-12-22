"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DemoLocked, LOCKED_CLASS, useDemo } from "@/components/shared/DemoLocked";
import { Switch } from "@/components/ui/switch";
import { chatIsOn, CHAT_ROOMS_KEY, CHAT_STATE_KEY, useChatState, useConnectChat, useDisconnectChat } from "@/hooks/useChat";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { networkName, type ChatLayoutPref, type ChatMediaRetention } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import { NetworkIcon } from "@/components/chat/NetworkIcon";
import { STACK_NETWORKS } from "@/components/settings/bridgeNetworks";
import { NetworkBetaBadge } from "./BridgeLoginDialog";
import { BridgeLoginHost } from "./accounts/ChatAccounts";
import { ChatAccountsSection } from "./accounts/FeatureAccounts";
import { ChatKeepDeletedSetting } from "./ChatKeepDeleted";
import { ChatHistory } from "./ChatHistory";
import { ChatSearchIndexSetting } from "./ChatSearchIndex";
import { announceChatConnect, MatrixAccountSection } from "./MatrixAccount";
import { SegmentedControl, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { SharingPointer } from "./sharing/SharingPointer";
import { NotificationPointer } from "./notifications/NotificationPointer";
import { useSavePrefs } from "./useSavePrefs";
import { confirmDialog } from "@/components/shared/ConfirmDialog";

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
        <ChatAccountsSection />
      ) : (
        !serverOff && <SupportedNetworks reason={demo ? "demo" : state.mode === "internal" && !state.connected ? "off" : "none"} />
      )}
      {!!state.mode && (state.external_available !== false || state.external) && <MatrixAccountSection account={state.external ?? null} />}
      {chatIsOn(state) && <LayoutSetting />}
      {chatIsOn(state) && <NotificationPointer id="setting-chat-notify-pointer" what="chat" target="setting-chat-notifications" />}
      {!demo && <ChatHistory />}
      {chatIsOn(state) && <ChatSearchIndexSetting />}
      {chatIsOn(state) && <ChatKeepDeletedSetting />}
      <BridgeLoginHost />
      <SharingPointer id="setting-chat-board-sharing" what="board" target="setting-board-sharing" />
    </SettingsPage>
  );
}
