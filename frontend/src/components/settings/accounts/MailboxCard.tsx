"use client";

import { Activity, Filter, Inbox, Plane, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PointMenuItem } from "@/components/shared/PointMenu";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { useTranslations } from "@/lib/i18n";
import type { SettingsTabId } from "@/lib/settingsRegistry";
import type { Identity } from "@/types/identity";
import { StatusBadge } from "../SettingsUi";
import { AddressSummary } from "./AddressSummary";
import { AutoEmpty } from "./AutoEmpty";
import { MailboxColourRow } from "./AccountColour";
import { CardShell, PartChip } from "./CardShell";
import { MAILBOX_KEY } from "./model";

function TabLink({ tab, children }: { tab: SettingsTabId; children: React.ReactNode }) {
  return (
    <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => useUiStore.getState().setSettingsTab(tab)}>
      {children}
    </button>
  );
}

/**
 * The mailbox you sign in to Rave with, as the first row: "Mailbox ·
 * alice@example.com", its Mail chip and Signed in; opened, what it is, its
 * server, emptying its Trash and Junk automatically, its colour, and where
 * signing in, security, filters, vacation and storage live (links, not
 * copies; also in its ⋯ menu). Its addresses (those that belong to no
 * connected account) are counted, a link to the address table where they
 * are managed.
 */
export function MailboxCard({
  identities,
  open,
  onToggle,
  smtpDefault,
}: {
  identities: Identity[];
  open: boolean;
  onToggle: () => void;
  smtpDefault: boolean;
}) {
  const t = useTranslations("settings.mailbox");
  const ta = useTranslations("settings.accounts");
  const tabs = useTranslations("settings.tabs");
  const tc = useTranslations("common");
  const accounts = useAuthStore((s) => s.accounts);
  const activeId = useAuthStore((s) => s.activeAccountId);
  const me = accounts.find((a) => a.id === activeId) ?? accounts[0];
  const title = ta("mailboxCard");
  const go = (tab: SettingsTabId) => () => useUiStore.getState().setSettingsTab(tab);
  const menu: PointMenuItem[] = [
    { key: "security", label: tabs("security"), icon: <Shield className="size-4" />, onSelect: go("security") },
    { key: "filters", label: tabs("filters"), icon: <Filter className="size-4" />, onSelect: go("filters") },
    { key: "vacation", label: tabs("vacation"), icon: <Plane className="size-4" />, onSelect: go("vacation") },
    { key: "status", label: tabs("status"), icon: <Activity className="size-4" />, onSelect: go("status") },
  ];

  return (
    <CardShell
      id="setting-mailbox"
      cardKey={MAILBOX_KEY}
      label={title}
      open={open}
      onToggle={onToggle}
      avatar={
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Inbox className="size-5" />
        </span>
      }
      name={title}
      identity={me?.email ?? t("thisMailbox")}
      chips={<PartChip part="mail" label={ta("parts.mail")} tone="ok" title={smtpDefault ? ta("partMailBoth") : ta("chipReceiving")} />}
      status={{ tone: "ok", text: t("signedIn") }}
      action={
        <Button type="button" size="sm" variant="outline" onClick={onToggle} aria-expanded={open} aria-label={ta("editAccount", { name: title })}>
          {tc("edit")}
        </Button>
      }
      menu={menu}
      menuLabel={ta("rowMenu", { name: title })}
    >
      <div className="divide-y divide-border border-t border-border">
        <div className="space-y-1 px-4 py-3">
          <p className="text-xs text-muted-foreground" data-testid="mailbox-explained">
            {ta("mailboxExplained")}
          </p>
          <p className="text-xs text-muted-foreground">
            <AddressSummary identities={identities} ownRoute={(r) => r.kind === "default"} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1 basis-40">
            <div className="truncate text-sm font-medium">{me?.email ?? t("thisMailbox")}</div>
            {me?.imapHost && <div className="truncate text-xs text-muted-foreground">{t("server", { host: me.imapHost })}</div>}
          </div>
          <StatusBadge tone="ok">{t("signedIn")}</StatusBadge>
        </div>
        <AutoEmpty />
        <MailboxColourRow />
        <div className="space-y-1 px-4 py-3 text-xs text-muted-foreground">
          <p>{t.rich("signInHint", { link: (chunks) => <TabLink tab="security">{chunks}</TabLink> })}</p>
          <p className="flex flex-wrap gap-x-2" data-testid="mailbox-links">
            <span>{ta("mailboxLinks")}</span>
            <TabLink tab="security">{tabs("security")}</TabLink>
            <TabLink tab="filters">{tabs("filters")}</TabLink>
            <TabLink tab="vacation">{tabs("vacation")}</TabLink>
          </p>
          <p>{ta.rich("storageLink", { link: (chunks) => <TabLink tab="status">{chunks}</TabLink> })}</p>
        </div>
      </div>
    </CardShell>
  );
}
