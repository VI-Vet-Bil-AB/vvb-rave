"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Settings, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { useDemo } from "@/components/shared/DemoLocked";
import type { PointMenuItem } from "@/components/shared/PointMenu";
import { formatPhoneForDisplay } from "@/lib/phoneDisplay";
import { NetworkIcon } from "@/components/chat/NetworkIcon";
import { CHAT_ROOMS_KEY, fetchRooms, findChatRoom, loginSignedOut, loginState, useChatBridges, useChatState } from "@/hooks/useChat";
import { addTargetId } from "@/lib/addSources";
import { networkName } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";
import type { BridgeLogin, ChatBridge } from "@/types/chat";
import { BridgeLoginDialog, NetworkBetaBadge, NetworkWarning } from "../BridgeLoginDialog";
import { STACK_NETWORKS } from "../bridgeNetworks";
import { DisconnectDialog, type DisconnectTarget } from "../DisconnectDialog";
import { CardShell, ServiceChip, type RowTone } from "./CardShell";

/*
 * Chat accounts (WhatsApp, Signal, Slack… through the server's bridges) as
 * cards in Settings → Accounts, next to the mail and calendar accounts. The
 * bridge sign-in dialog (QR code, pairing code…) is one dialog for the whole
 * app: Accounts opens it to add an account or sign one in again, and so does
 * Settings → Chat for an account that lost its login.
 */

/** The network a bridge serves ("whatsapp"), lower case. */
export function bridgeNetwork(bridge: ChatBridge): string {
  return String(typeof bridge.network === "string" ? bridge.network : bridge.id).toLowerCase();
}

/** Which bridge's sign-in dialog is open (one at a time). */
export const useBridgeLoginDialog = create<{ bridge: string | null; open: (bridge: string) => void; close: () => void }>((set) => ({
  bridge: null,
  open: (bridge) => set({ bridge }),
  close: () => set({ bridge: null }),
}));

/** The bridge sign-in dialog, wherever it was opened from. */
export function BridgeLoginHost() {
  const id = useBridgeLoginDialog((s) => s.bridge);
  const close = useBridgeLoginDialog((s) => s.close);
  const bridges = useChatBridges(id !== null);
  const bridge = id ? (bridges.data?.bridges.find((b) => b.id === id) ?? null) : null;
  if (!bridge) return null;
  return <BridgeLoginDialog bridge={bridge} onClose={close} />;
}

/**
 * Chat accounts can be listed and added here: chat is on for the user and
 * the server has bridges (never in the public demo, whose chat is shared).
 */
export function useChatAccounts() {
  const { data: state } = useChatState();
  const demo = useDemo();
  const available = !!state?.connected && !!state.bridges_available && !demo;
  const bridges = useChatBridges(available);
  const list = available ? (bridges.data?.bridges ?? []) : [];
  const cards = list.flatMap((bridge) =>
    (bridge.logins ?? []).map((login) => ({
      key: `chat-${bridge.id}-${login.id}`,
      bridge,
      login,
      error: loginSignedOut(login.state) ? loginState(login.state) || "signed_out" : null,
    })),
  );
  return { available, loading: available && bridges.isLoading, failed: available && bridges.isError, bridges: list, cards };
}

/** How a login's bridge state reads, and how it is coloured: fine, passing, or the user must act. */
export function useLoginStateLabel() {
  const t = useTranslations("settings.chat");
  return (state: unknown): { label: string; tone: "ok" | "wait" | "error" } => {
    switch (loginState(state)) {
      case "CONNECTED":
        return { label: t("stateConnected"), tone: "ok" };
      case "CONNECTING":
      case "BACKFILLING":
        return { label: t("stateConnecting"), tone: "wait" };
      case "TRANSIENT_DISCONNECT":
        return { label: t("stateReconnecting"), tone: "wait" };
      case "BAD_CREDENTIALS":
      case "LOGGED_OUT":
        return { label: t("stateSignedOut"), tone: "error" };
      case "UNKNOWN":
      case "":
        return { label: t("stateUnknown"), tone: "wait" };
      default:
        return { label: t("stateProblem"), tone: "error" };
    }
  };
}

/** A chat account's row tone, from its bridge and its login's state. */
export function chatRowTone(bridge: Pick<ChatBridge, "error">, login: Pick<BridgeLogin, "state">): RowTone {
  if (bridge.error) return "broken";
  switch (loginState(login.state)) {
    case "CONNECTED":
      return "ok";
    case "CONNECTING":
    case "BACKFILLING":
    case "TRANSIENT_DISCONNECT":
    case "UNKNOWN":
    case "":
      return "attention";
    default:
      return "broken";
  }
}

/** Open the bridge bot's room (its notices and commands) in Chat. */
function useOpenBridgeChat() {
  const t = useTranslations("settings.chat");
  const qc = useQueryClient();
  return async (room: string) => {
    const get = (staleTime: number) => qc.fetchQuery({ queryKey: CHAT_ROOMS_KEY, queryFn: fetchRooms, staleTime }).catch(() => undefined);
    if (!findChatRoom(await get(30_000), room) && !findChatRoom(await get(0), room)) {
      toast(t("bridgeChatMissing"));
      return;
    }
    const ui = useUiStore.getState();
    ui.setChatRoom(room);
    ui.setViewMode("chat");
  };
}

/**
 * How a chat account's row names it: the network in bold and the number or
 * name it is signed in as ("WhatsApp · +46 70 123 45 67"); a Slack account
 * by its workspace, with the identity signed in to it when the bridge says
 * ("Acme · alice@example.com").
 */
export function chatRowName(network: string, login: Pick<BridgeLogin, "id" | "name">): { name: string; identity: string } {
  const raw = (login.name || login.id).trim();
  if (network === "slack") {
    // The bridge names a Slack login "<workspace> - <email>" (older ones "<workspace> (<user>)").
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(raw) ?? /^(.+?)\s*\((.+)\)$/.exec(raw);
    return m ? { name: m[1], identity: m[2] } : { name: raw, identity: "" };
  }
  return { name: networkName(network), identity: formatPhoneForDisplay(raw) };
}

/** One chat account (a login on a bridged network) as an account row. */
export function ChatAccountCard({
  bridge,
  login,
  open,
  onToggle,
  onRemove,
}: {
  bridge: ChatBridge;
  login: BridgeLogin;
  open: boolean;
  onToggle: () => void;
  onRemove: (target: DisconnectTarget) => void;
}) {
  const t = useTranslations("settings.chat");
  const ta = useTranslations("settings.accounts");
  const stateLabel = useLoginStateLabel();
  const openBridgeChat = useOpenBridgeChat();
  const openLogin = useBridgeLoginDialog((s) => s.open);
  const network = bridgeNetwork(bridge);
  const name = networkName(network);
  const state = stateLabel(login.state);
  const signedOut = loginSignedOut(login.state);
  const room = bridge.management_room;
  const only = (bridge.logins ?? []).length === 1;
  const shown = chatRowName(network, login);
  const tone = chatRowTone(bridge, login);

  const openChats = () => {
    const ui = useUiStore.getState();
    ui.setChatSearchQuery(`network:${network}`);
    ui.setViewMode("chat");
  };

  const menu: PointMenuItem[] = [
    ...(room ? [{ key: "bridge", label: t("openBridgeChat"), icon: <MessageSquare className="size-4" />, onSelect: () => void openBridgeChat(room), testId: "chat-bridge-open-room" }] : []),
    { key: "settings", label: ta("chatSettings"), icon: <Settings className="size-4" />, onSelect: () => useUiStore.getState().setSettingsTab("chat") },
    { key: "remove", label: t("remove"), icon: <Trash2 className="size-4" />, destructive: true, onSelect: () => onRemove({ bridge: bridge.id, network: name, login, only }) },
  ];

  return (
    <CardShell
      cardKey={`chat-${bridge.id}-${login.id}`}
      label={`${name}: ${login.name}`}
      open={open}
      onToggle={onToggle}
      avatar={<NetworkIcon network={network} className="size-10 shrink-0" />}
      name={
        <span className="inline-flex items-center gap-2">
          {shown.name}
          <NetworkBetaBadge network={network} />
        </span>
      }
      identity={shown.identity || undefined}
      chips={<ServiceChip tone={tone === "broken" ? "error" : tone === "ok" ? "ok" : "muted"}>{ta("parts.chat")}</ServiceChip>}
      status={{ tone, text: bridge.error ? t("bridgeError", { network: name }) : state.label }}
      action={
        signedOut && !bridge.error ? (
          <Button size="sm" onClick={() => openLogin(bridge.id)} aria-label={t("signInAgainNamed", { name: login.name, network: name })}>
            {t("signInAgain")}
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={openChats} data-testid="chat-open-chats">
            {ta("openChats")}
          </Button>
        )
      }
      menu={menu}
      menuLabel={ta("rowMenu", { name: `${name}: ${login.name}` })}
    >
      <div className="space-y-2 border-t border-border p-4 text-sm" data-testid="chat-bridge" data-bridge={bridge.id}>
        <p className="text-xs text-muted-foreground" data-testid="chat-bridge-login-state" data-state={loginState(login.state)}>
          {state.label}
          {state.tone !== "ok" && login.state_message && ` · ${login.state_message}`}
        </p>
        <NetworkWarning network={network} compact />
        <button
          type="button"
          className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          onClick={() => useUiStore.getState().setSettingsTab("chat")}
          data-testid="chat-settings-link"
        >
          {ta("chatSettingsLink")}
        </button>
      </div>
    </CardShell>
  );
}

/** Removing a chat account: the shared dialog (what happens to its chats), focus back sensibly. */
export function useChatAccountRemoval() {
  const [removing, setRemoving] = useState<DisconnectTarget | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const start = (target: DisconnectTarget) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRemoving(target);
  };
  const dialog = removing && (
    <DisconnectDialog
      target={removing}
      onClose={() => {
        setRemoving(null);
        // Once the account is gone, so is its Remove button: focus the page's Add.
        setTimeout(() => {
          if (opener.current?.isConnected) return;
          document.querySelector<HTMLElement>('[data-testid="accounts-add"]')?.focus();
        }, 0);
      }}
    />
  );
  return { start, dialog };
}

/**
 * The networks Rave can bridge that this server has not set up, so users see
 * they exist: each with what the server's admin does to add it.
 */
export function MoreNetworks({ have, highlight }: { have: string[]; /** A chooser source a search pointed at ("chat-telegram"): open, at that network. */ highlight?: string | null }) {
  const t = useTranslations("settings.chat");
  const missing = STACK_NETWORKS.filter((n) => !have.includes(n));
  if (missing.length === 0) return null;
  const pointed = missing.some((n) => highlight === `chat-${n}`);
  return (
    <details className="group" data-testid="chat-more-networks" open={pointed || undefined}>
      <summary className="cursor-pointer text-xs text-muted-foreground">{t("moreNetworks", { count: missing.length })}</summary>
      <p className="mt-2 text-xs text-muted-foreground">{t("moreNetworksDescription")}</p>
      <ul className="mt-2 space-y-2">
        {missing.map((n) => (
          <li key={n} id={addTargetId(`chat-${n}`)} tabIndex={-1} className="flex items-start gap-3" data-testid="chat-more-network" data-network={n}>
            <NetworkIcon network={n} className="size-6 shrink-0" />
            <div className="min-w-0 text-sm">
              <div className="flex items-center gap-2 font-medium">
                {networkName(n)}
                <NetworkBetaBadge network={n} />
              </div>
              <div className="text-xs text-muted-foreground">
                {t("moreNetworksHow", { id: n })}
                {n === "telegram" && <> {t("moreNetworksTelegram")}</>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
