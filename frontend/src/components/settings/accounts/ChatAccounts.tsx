"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { useDemo } from "@/components/shared/DemoLocked";
import { NetworkIcon } from "@/components/chat/NetworkIcon";
import { CHAT_ROOMS_KEY, fetchRooms, findChatRoom, loginSignedOut, loginState, useChatBridges, useChatState } from "@/hooks/useChat";
import { addTargetId } from "@/lib/addSources";
import { networkName } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";
import type { BridgeLogin, ChatBridge } from "@/types/chat";
import { BridgeLoginDialog, NetworkBetaBadge, NetworkWarning } from "../BridgeLoginDialog";
import { STACK_NETWORKS } from "../bridgeNetworks";
import { DisconnectDialog, type DisconnectTarget } from "../DisconnectDialog";
import { CardShell, ServiceChip } from "./CardShell";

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

/** One chat account (a login on a bridged network) as an account card. */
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

  return (
    <CardShell
      cardKey={`chat-${bridge.id}-${login.id}`}
      label={`${name}: ${login.name}`}
      open={open}
      onToggle={onToggle}
      icon={<NetworkIcon network={network} className="size-10 shrink-0" />}
      title={login.name}
      subtitle={
        <span className="inline-flex items-center gap-2">
          {name}
          <NetworkBetaBadge network={network} />
        </span>
      }
      summary={
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <ServiceChip tone={state.tone === "error" ? "error" : state.tone === "ok" ? "ok" : "muted"}>{ta("parts.chat")}</ServiceChip>
          </div>
          <p
            className={cn("text-xs", state.tone === "error" ? "font-medium text-destructive" : "text-muted-foreground")}
            data-testid="chat-bridge-login-state"
            data-state={loginState(login.state)}
          >
            {state.label}
          </p>
          {bridge.error && <p className="text-xs text-destructive">{t("bridgeError", { network: name })}</p>}
          {signedOut && !bridge.error && (
            <Button size="sm" onClick={() => openLogin(bridge.id)} aria-label={t("signInAgainNamed", { name: login.name, network: name })}>
              {t("signInAgain")}
            </Button>
          )}
        </>
      }
      actions={
        <>
          {room && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => void openBridgeChat(room)}
              title={t("openBridgeChat")}
              aria-label={t("openBridgeChatNamed", { network: name })}
              data-testid="chat-bridge-open-room"
            >
              <MessageSquare className="size-4" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title={t("remove")}
            aria-label={t("removeNamed", { name: login.name })}
            onClick={() => onRemove({ bridge: bridge.id, network: name, login, only })}
          >
            <Trash2 className="size-4" />
          </Button>
        </>
      }
    >
      <div className="space-y-2 border-t border-border p-4 text-sm" data-testid="chat-bridge" data-bridge={bridge.id}>
        {state.tone !== "ok" && login.state_message && <p className="text-xs text-muted-foreground">{login.state_message}</p>}
        <NetworkWarning network={network} />
        <p className="text-xs text-muted-foreground">{ta("chatCardHint")}</p>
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
