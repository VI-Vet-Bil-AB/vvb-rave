"use client";

import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PointMenuItem } from "@/components/shared/PointMenu";
import { useTranslations } from "@/lib/i18n";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import { sendThroughTarget } from "./AccountsOverview";
import { CardShell, ServiceChip } from "./CardShell";
import type { OutgoingServer } from "./model";

/**
 * An outgoing (SMTP) server as a row in the list of accounts, made from the
 * addresses that send through it (one row per host): "Mailgun · 3
 * addresses", a Sending chip and the host. It is read-only: each address
 * keeps its own login, listed in its details, and is changed with Send
 * through on the address (the links and the ⋯ menu open that form in the
 * address table).
 */
export function OutgoingServerCard({ server, open, onToggle }: { server: OutgoingServer; open: boolean; onToggle: () => void }) {
  const t = useTranslations("settings.accounts");
  const ti = useTranslations("settings.identities");
  const animationsOff = useUiStore((s) => s.effectiveAnimationMode === "off");
  const sendThrough = (id: number) => () => focusSettingsTarget(sendThroughTarget(id), !animationsOff);
  const smtp = server.identities[0]?.smtp;
  const address = smtp ? `${server.host}:${smtp.port}` : server.host;
  const menu: PointMenuItem[] = server.identities.map((i) => ({
    key: `send-${i.id}`,
    label: ti("sendThroughFor", { name: i.email }),
    icon: <Send className="size-4" />,
    onSelect: sendThrough(i.id),
  }));
  return (
    <CardShell
      cardKey={server.key}
      label={server.name}
      open={open}
      onToggle={onToggle}
      avatar={
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-background text-muted-foreground">
          <Send className="size-4.5" />
        </span>
      }
      name={server.name}
      identity={t("addressCount", { count: server.identities.length })}
      chips={
        <>
          <ServiceChip tone="ok">{t("chipSending")}</ServiceChip>
          {server.name !== server.host && (
            <span className="min-w-0 truncate text-xs text-muted-foreground" data-testid="outgoing-host">
              {server.host}
            </span>
          )}
        </>
      }
      action={
        <Button type="button" size="sm" variant="outline" onClick={onToggle} aria-expanded={open} aria-label={t("showDetails", { name: server.name })}>
          {t("details")}
        </Button>
      }
      menu={menu}
      menuLabel={t("rowMenu", { name: server.name })}
    >
      <div className="space-y-2 border-t border-border p-4 text-xs text-muted-foreground">
        <p>
          {t("outgoingServer")}: {address}
        </p>
        <div className="space-y-1">
          <p>{t("outgoingLogins")}</p>
          <ul className="space-y-1" data-testid="outgoing-logins">
            {server.identities.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-1.5" data-testid="outgoing-login">
                <button
                  type="button"
                  className="break-all text-left underline underline-offset-2 hover:text-foreground"
                  onClick={sendThrough(i.id)}
                  aria-label={ti("sendThroughFor", { name: i.email })}
                >
                  {i.email}
                </button>
                <span>· {t("outgoingLogin", { user: i.smtp?.username || "—" })}</span>
              </li>
            ))}
          </ul>
        </div>
        <p>{t("outgoingHint")}</p>
      </div>
    </CardShell>
  );
}
