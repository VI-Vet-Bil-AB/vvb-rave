"use client";

import { Archive, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRetentionLocks } from "@/hooks/useFileRetention";
import { errorMessage } from "@/lib/apiErrors";
import { formatDate } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsBlock, SettingsSection } from "./SettingsUi";

/**
 * Settings → Files → Bookkeeping and archives: the folders with a retention
 * lock (*Keep files for N years*, set in a folder's details), each to open,
 * and how Files treats the same file added twice.
 */
export function FilesArchiveSettings() {
  const t = useTranslations("settings.files");
  const tr = useTranslations("files.retention");
  const tc = useTranslations("common");
  const locks = useRetentionLocks();
  const setFilesPlace = useUiStore((s) => s.setFilesPlace);
  const list = locks.data ?? [];

  return (
    <SettingsSection title={t("archive")}>
      <SettingsBlock id="setting-files-retention" label={t("retention")} description={t("retentionHint")}>
        {locks.isLoading ? (
          <p className="text-sm text-muted-foreground">{tc("loading")}</p>
        ) : locks.error ? (
          <p className="text-sm text-destructive">{errorMessage(locks.error)}</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="retention-none">
            {t("retentionNone")}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border" data-testid="retention-locks">
            {list.map((l) => (
              <li key={l.folder_id} className="flex items-center gap-3 px-3 py-2">
                <Archive className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium" title={l.path}>
                    {l.path}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {tr("keptYears", { years: l.years })}
                    {l.set_at > 0 ? ` · ${t("retentionSince", { date: formatDate(l.set_at * 1000) })}` : ""}
                    {l.trashed ? ` · ${t("retentionInTrash")}` : ""}
                  </div>
                </div>
                {!l.trashed && (
                  <Button variant="outline" size="xs" onClick={() => setFilesPlace(String(l.folder_id), true)}>
                    <FolderOpen className="size-3.5" />
                    {tc("open")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingsBlock>
      <SettingsBlock id="setting-files-duplicates" label={t("duplicates")} description={t("duplicatesHint")}>
        {null}
      </SettingsBlock>
    </SettingsSection>
  );
}
