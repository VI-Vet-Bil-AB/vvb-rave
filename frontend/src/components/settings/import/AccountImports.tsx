"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DriveImportControls } from "@/components/files/FilesImport";
import { useCalDavAccounts } from "@/hooks/useCalDavAccounts";
import { useFetchAccounts } from "@/hooks/useFetchAccounts";
import { driveImportOf, useFilesImports } from "@/hooks/useFilesImport";
import { calendarOn, useGoogleCalendars } from "@/hooks/useGoogleCalendars";
import { useGraphCalendars } from "@/hooks/useGraphCalendars";
import { useServerCapability } from "@/hooks/usePgp";
import { addTargetId } from "@/lib/addSources";
import { useTranslations } from "@/lib/i18n";
import { useSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import { ImportPanel } from "../accounts/ImportPanel";
import { providerOf, type Provider } from "../accounts/model";

/** Settings → Accounts with + Add open at one choice ("gmail", "microsoft", "imap", "google", "caldav"). */
export function openAccountsAddAt(choice: string): void {
  useSettingsTarget.getState().request(addTargetId(choice));
  useUiStore.getState().setSettingsTab("accounts");
}

function AddButton({ choice, label }: { choice: string; label: string }) {
  return (
    <Button size="sm" variant="outline" onClick={() => openAccountsAddAt(choice)} data-testid={`import-add-${choice}`}>
      <Plus className="size-4" />
      {label}
    </Button>
  );
}

/**
 * The whole mailbox of an account you add here: the mail accounts of this
 * kind, each with the same import as on its card (the estimate, the folders,
 * progress with Stop and Resume), or *Add* when there is none yet.
 */
export function AccountMailImports({ provider, choice }: { provider: Provider; choice: "gmail" | "microsoft" | "imap" }) {
  const t = useTranslations("importExport.accounts");
  const fetch = useFetchAccounts();
  const accounts = (fetch.data?.accounts ?? []).filter((a) => providerOf(a, null) === provider);
  return (
    <div className="space-y-3" data-testid={`account-mail-imports-${choice}`}>
      {accounts.length === 0 ? (
        <>
          <p className="text-xs text-muted-foreground">{t(`mailNone.${choice}` as "mailNone.gmail")}</p>
          <AddButton choice={choice} label={t(`add.${choice}` as "add.gmail")} />
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{t("mailHint")}</p>
          {accounts.map((a) => (
            <div key={a.id} className="space-y-2 rounded-md border border-border p-3">
              <p className="text-sm font-medium">{a.name || a.username}</p>
              <ImportPanel mail={a} embedded />
            </div>
          ))}
          <AddButton choice={choice} label={t("addAnother")} />
        </>
      )}
    </div>
  );
}

/** What syncs from an account: the ones connected that bring `part`, or how to connect one. */
function SyncedList({ names, none, choice, addLabel }: { names: string[]; none: string; choice: string; addLabel: string }) {
  const t = useTranslations("importExport.accounts");
  if (names.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">{none}</p>
        <AddButton choice={choice} label={addLabel} />
      </div>
    );
  }
  return (
    <p className="text-xs text-muted-foreground" data-testid="synced-from">
      {t("syncedFrom", { accounts: names.join(", ") })}
    </p>
  );
}

/** Google's calendars or contacts: they sync (not copied once), from the Google accounts connected for them. */
export function GoogleSync({ part }: { part: "calendars" | "contacts" }) {
  const t = useTranslations("importExport.accounts");
  const google = useGoogleCalendars();
  if (google.data && !google.data.configured) return <p className="text-xs text-muted-foreground">{t("googleNotSetUp")}</p>;
  const accounts = google.data?.accounts ?? [];
  const names = (part === "calendars" ? accounts.filter(calendarOn) : accounts.filter((a) => a.contacts?.enabled)).map((a) => a.email);
  return <SyncedList names={names} none={t(`googleNone.${part}` as "googleNone.calendars")} choice="google" addLabel={t("add.google")} />;
}

/** Outlook.com and Microsoft 365 calendars: they sync once the account is added. */
export function MicrosoftCalendars() {
  const t = useTranslations("importExport.accounts");
  const graph = useGraphCalendars();
  if (graph.data && !graph.data.available) return <p className="text-xs text-muted-foreground">{t("microsoftNotSetUp")}</p>;
  const names = (graph.data?.accounts ?? []).map((a) => a.email);
  return <SyncedList names={names} none={t("microsoftNone")} choice="microsoft" addLabel={t("add.microsoft")} />;
}

/** Calendars and address books of another server (CalDAV/CardDAV): they sync once the account is added. */
export function DavSync() {
  const t = useTranslations("importExport.accounts");
  const caldavOn = useServerCapability("calendar_caldav", false);
  const caldav = useCalDavAccounts();
  if (!caldavOn) return <p className="text-xs text-muted-foreground">{t("davNotSetUp")}</p>;
  const names = (caldav.data?.available ? caldav.data.accounts : []).map((a) => a.name);
  return <SyncedList names={names} none={t("davNone")} choice="caldav" addLabel={t("add.caldav")} />;
}

/** A Google Drive into Files: per connected Google account, the same controls as Files → Import. */
export function DriveImports() {
  const t = useTranslations("files.import");
  const ta = useTranslations("importExport.accounts");
  const imports = useFilesImports();
  const google = useGoogleCalendars();
  const jobs = imports.data?.jobs ?? [];
  const accounts = google.data?.accounts ?? [];
  const configured = imports.data?.google_configured ?? google.data?.configured ?? false;
  if (!configured) return <p className="text-xs text-muted-foreground">{t("driveNotSetUp")}</p>;
  return (
    <div className="space-y-3" data-testid="drive-imports">
      <p className="text-xs text-muted-foreground">{t("driveHint")}</p>
      {accounts.length === 0 ? (
        <AddButton choice="google" label={ta("add.google")} />
      ) : (
        accounts.map((a) => <DriveImportControls key={a.id} account={a} job={driveImportOf(jobs, a.email)} showEmail />)
      )}
    </div>
  );
}
