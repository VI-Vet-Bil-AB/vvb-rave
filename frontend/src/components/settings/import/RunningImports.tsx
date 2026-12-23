"use client";

import { Button } from "@/components/ui/button";
import { useFetchAccounts } from "@/hooks/useFetchAccounts";
import { importPercent as filesPercent, useFilesImports } from "@/hooks/useFilesImport";
import { mailImportPercent, useMailImports } from "@/hooks/useMailImport";
import { useNotebookImports } from "@/hooks/useNotebook";
import { useImportRequirements } from "@/hooks/useSettingsRequirements";
import { openImport, type ImportSource } from "@/lib/importSources";
import { useTranslations } from "@/lib/i18n";
import { formatNumber } from "@/lib/i18n/format";
import { SettingsSection } from "../SettingsUi";
import { importPercent as accountPercent } from "../accounts/ImportPanel";
import { providerOf } from "../accounts/model";
import { ProgressBar } from "./ProgressBar";

interface Running {
  key: string;
  name: string;
  percent: number | null;
  source: ImportSource;
}

const MAIL_FILE_SOURCE = { zip: "takeout", mbox: "mbox", pst: "pst" } as const;

/**
 * The imports running now, whatever started them (an account card, Files,
 * Notes or this page), each with its progress and a way to its source's
 * checklist. Nothing is shown while none runs.
 */
export function RunningImports() {
  const t = useTranslations("importExport.running");
  const has = useImportRequirements();
  const fetch = useFetchAccounts({ enabled: has("fetch_accounts") });
  const mail = useMailImports(has("mail_files"));
  const files = useFilesImports(has("files"));
  const notes = useNotebookImports(has("notebook"));

  const running: Running[] = [
    ...(fetch.data?.accounts ?? [])
      .filter((a) => a.import?.state === "running")
      .map((a) => {
        const p = providerOf(a, null);
        return { key: `account-${a.id}`, name: a.name || a.username, percent: accountPercent(a.import!), source: (p === "google" ? "gmail" : p === "microsoft" ? "outlook" : "imap") as ImportSource };
      }),
    ...(mail.data?.jobs ?? [])
      .filter((j) => j.state === "running")
      .map((j) => ({ key: `mail-${j.id}`, name: j.source.name, percent: mailImportPercent(j), source: MAIL_FILE_SOURCE[j.format] as ImportSource })),
    ...(files.data?.jobs ?? [])
      .filter((j) => j.state === "running")
      .map((j) => ({
        key: `files-${j.id}`,
        name: j.kind === "takeout" ? (j.archive_name ?? "Takeout") : j.kind === "paperless" ? (j.source_url ?? "Paperless-ngx") : (j.account_email ?? "Google Drive"),
        percent: filesPercent(j),
        source: (j.kind === "takeout" ? "takeout" : j.kind === "paperless" ? "paperless" : "drive") as ImportSource,
      })),
    ...(notes.data?.jobs ?? [])
      .filter((j) => j.state === "running")
      .map((j) => ({ key: `notes-${j.id}`, name: j.archive_name, percent: j.total > 0 ? Math.min(99, Math.floor((j.done / j.total) * 100)) : null, source: "trilium" as ImportSource })),
  ];
  if (running.length === 0) return null;
  return (
    <SettingsSection id="setting-import-running" title={t("title")}>
      {running.map((r) => (
        <div key={r.key} className="flex flex-wrap items-center gap-3 p-4" data-testid="running-import">
          <div className="min-w-48 flex-1 space-y-1">
            <div className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{r.percent === null ? t("working") : formatNumber(r.percent / 100, { style: "percent" })}</span>
            </div>
            <ProgressBar percent={r.percent} label={t("progress", { name: r.name })} />
          </div>
          <Button size="sm" variant="ghost" onClick={() => openImport(r.source)}>
            {t("open")}
          </Button>
        </div>
      ))}
    </SettingsSection>
  );
}
