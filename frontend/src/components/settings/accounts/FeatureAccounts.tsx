"use client";

import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NetworkIcon } from "@/components/chat/NetworkIcon";
import { calendarOn, useGoogleCalendars } from "@/hooks/useGoogleCalendars";
import { useCalDavAccounts } from "@/hooks/useCalDavAccounts";
import { useCalendarSubscriptions } from "@/hooks/useCalendarSubscriptions";
import { useGraphCalendars } from "@/hooks/useGraphCalendars";
import { loginSignedOut } from "@/hooks/useChat";
import { addTargetId } from "@/lib/addSources";
import { networkName } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import { useSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsSection } from "../SettingsUi";
import { CHOICE_ICONS, type ChoiceGroup } from "./AddChooser";
import { bridgeNetwork, useBridgeLoginDialog, useChatAccounts } from "./ChatAccounts";
import { ProviderIcon } from "./ProviderIcon";
import { accountsQuery } from "./rowOrder";

/** One connected account as a feature's settings list it. */
export interface FeatureAccountRow {
  key: string;
  icon: ReactNode;
  name: string;
  /** What kind of account, or its state. */
  detail?: string;
  /** In red: the account needs the user (signed out). */
  problem?: boolean;
  /** A button of its own (Sign in again). */
  action?: ReactNode;
}

/** Settings → Accounts, with the + Add chooser open at `group` (or a source: "group-chat", "gmail"). */
export function openAccountsAdd(group?: ChoiceGroup) {
  useSettingsTarget.getState().request(addTargetId(group ? `group-${group}` : undefined));
  useUiStore.getState().setSettingsTab("accounts");
}

/**
 * The accounts a feature (Calendar, Contacts, Chat) gets its data from, on
 * that feature's settings tab: the ones connected, a "+ Add" that opens the
 * chooser on Settings → Accounts at the feature's group, and a way to the
 * Accounts page where they are managed. One look on every tab. The
 * feature's import and export choices are a section of their own beside it
 * (import/FeatureImportExport).
 */
export function FeatureAccounts({
  id,
  feature,
  description,
  rows,
  group,
  addLabel,
  loading,
  children,
}: {
  /** The section's id (settings search). */
  id: string;
  feature: "calendar" | "contacts" | "chat";
  description: string;
  rows: FeatureAccountRow[];
  group: ChoiceGroup;
  addLabel: string;
  loading?: boolean;
  /** More under the list (a load error). */
  children?: ReactNode;
}) {
  const t = useTranslations("settings.featureAccounts");
  return (
    <SettingsSection
      id={id}
      title={t("title")}
      description={description}
      actions={
        <Button type="button" size="sm" variant="outline" onClick={() => openAccountsAdd(group)} data-testid={`${feature}-accounts-add`}>
          <Plus className="size-4" />
          {addLabel}
        </Button>
      }
    >
      <div data-testid="feature-accounts" data-feature={feature}>
        {rows.length === 0 && !loading && <p className="p-4 text-sm text-muted-foreground">{t("none")}</p>}
        {rows.length > 0 && (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.key} className="flex flex-wrap items-center gap-3 p-4" data-testid="feature-account" data-problem={r.problem || undefined}>
                <span aria-hidden className="flex size-7 shrink-0 items-center justify-center">
                  {r.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{r.name}</div>
                  {r.detail && <div className={r.problem ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>{r.detail}</div>}
                </div>
                {r.action}
              </li>
            ))}
          </ul>
        )}
        {children}
        <div className="p-4">
          <Button variant="outline" size="sm" onClick={() => useUiStore.getState().setSettingsTabQuery("accounts", accountsQuery(feature))} data-testid={`${feature}-open-accounts`}>
            {t("open")}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}

const googleIcon = <ProviderIcon provider="google" className="size-6 border-0 bg-transparent" />;

/** Settings → Calendar: the accounts its calendars come from. */
export function CalendarAccounts() {
  const t = useTranslations("settings.featureAccounts");
  const google = useGoogleCalendars();
  const graph = useGraphCalendars();
  const caldav = useCalDavAccounts();
  const subs = useCalendarSubscriptions();
  const rows: FeatureAccountRow[] = [
    ...(google.data?.accounts ?? []).filter(calendarOn).map((a) => ({ key: `g-${a.id}`, icon: googleIcon, name: a.email, detail: t("kindGoogle") })),
    ...(graph.data?.available ? graph.data.accounts : []).map((a) => ({
      key: `m-${a.id}`,
      icon: <ProviderIcon provider="microsoft" className="size-6 border-0 bg-transparent" />,
      name: a.email,
      detail: t("kindMicrosoft"),
    })),
    ...(caldav.data?.available ? caldav.data.accounts : [])
      .filter((a) => a.calendars_enabled)
      .map((a) => ({ key: `c-${a.id}`, icon: CHOICE_ICONS.caldav, name: a.name, detail: t("kindCaldav") })),
    ...(subs.data?.subscriptions ?? []).map((s) => ({ key: `s-${s.id}`, icon: CHOICE_ICONS.subscription, name: s.name, detail: t("kindSubscription") })),
  ];
  return (
    <FeatureAccounts
      id="setting-calendar-accounts"
      feature="calendar"
      description={t("calendarDescription")}
      rows={rows}
      group="calendar"
      addLabel={t("addCalendar")}
      loading={google.isLoading}
    />
  );
}

/** Settings → Contacts: the accounts its address books come from. */
export function ContactsAccounts() {
  const t = useTranslations("settings.featureAccounts");
  const google = useGoogleCalendars();
  const caldav = useCalDavAccounts();
  const rows: FeatureAccountRow[] = [
    ...(google.data?.accounts ?? []).filter((a) => a.contacts?.enabled).map((a) => ({ key: `g-${a.id}`, icon: googleIcon, name: a.email, detail: t("kindGoogle") })),
    ...(caldav.data?.available ? caldav.data.accounts : [])
      .filter((a) => a.contacts.enabled)
      .map((a) => ({ key: `c-${a.id}`, icon: CHOICE_ICONS.caldav, name: a.name, detail: t("kindCaldav") })),
  ];
  return (
    <FeatureAccounts
      id="setting-contacts-accounts"
      feature="contacts"
      description={t("contactsDescription")}
      rows={rows}
      group="calendar"
      addLabel={t("addContacts")}
      loading={google.isLoading}
    />
  );
}

/**
 * Settings → Chat: the chat accounts (WhatsApp, Signal…), each with its
 * state; one that lost its login has *Sign in again*, the same sign-in as on
 * Accounts.
 */
export function ChatAccountsSection() {
  const t = useTranslations("settings.featureAccounts");
  const tchat = useTranslations("settings.chat");
  const { cards, loading, failed } = useChatAccounts();
  const openLogin = useBridgeLoginDialog((s) => s.open);
  const rows: FeatureAccountRow[] = cards.map(({ key, bridge, login, error }) => {
    const network = bridgeNetwork(bridge);
    const signedOut = !!error && loginSignedOut(login.state) && !bridge.error;
    return {
      key,
      icon: <NetworkIcon network={network} className="size-7" />,
      name: login.name,
      detail: signedOut ? tchat("stateSignedOut") : networkName(network),
      problem: signedOut,
      action: signedOut ? (
        <Button
          size="sm"
          onClick={() => openLogin(bridge.id)}
          aria-label={tchat("signInAgainNamed", { name: login.name, network: networkName(network) })}
        >
          {tchat("signInAgain")}
        </Button>
      ) : undefined,
    };
  });
  return (
    <FeatureAccounts
      id="setting-chat-networks"
      feature="chat"
      description={t("chatDescription")}
      rows={rows}
      group="chat"
      addLabel={t("addChat")}
      loading={loading}
    >
      {failed && <p className="p-4 text-sm text-destructive">{tchat("loadFailed")}</p>}
    </FeatureAccounts>
  );
}
