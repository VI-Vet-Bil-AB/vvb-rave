"use client";

import { toast } from "sonner";
import { choose } from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SearchableJobs, useStartSearchableJob } from "@/components/files/MakeSearchable";
import { useFilesSettings, useUpdateFilesSettings } from "@/hooks/useFiles";
import { useSearchableJobs } from "@/hooks/useSearchable";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { ScanFoldersSettings } from "./ScanFoldersSettings";
import { FilesArchiveSettings } from "./FilesArchiveSettings";
import { FilesViewsSettings } from "./FilesViewsSettings";
import { DocumentFieldsSettings } from "./DocumentFieldsSettings";
import { SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";

/**
 * Settings → Files: *Make scans searchable*. A scan or a photo of a document
 * (and a PDF of scanned pages) whose text the OCR reads gets a new version: a
 * PDF with the pages as they were and the text on top, invisible. The
 * original stays as the version before (pinned); restoring it brings the
 * picture back. Off by default: it changes the user's files (a photo becomes
 * a PDF), so only when asked for. The switch is for files read from then
 * on: turning it on asks once whether to make the existing ones searchable
 * too (a background job, also started from its own row). Below it the
 * *Scan folders* (ScanFoldersSettings).
 */
export function FilesSettings() {
  const t = useTranslations("settings.files");
  const tc = useTranslations("common");
  const { data } = useFilesSettings();
  const update = useUpdateFilesSettings();
  const jobs = useSearchableJobs();
  const running = jobs.data?.jobs.some((j) => j.state === "running") ?? false;
  const existing = useStartSearchableJob();
  const ocr = data?.ocr ?? false;

  /** Turned on: also the files already there? */
  const askExisting = async () => {
    const all = await choose({ title: t("askTitle"), message: t("askText"), cancelLabel: t("askSkip"), choices: [{ value: true, label: t("askAll") }] });
    if (all) existing.run({ kind: "all" });
  };

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <SettingsSection title={t("scans")}>
        <SettingsRow
          id="setting-searchable-pdf"
          label={t("searchablePdf")}
          description={data && !data.ocr ? t("searchablePdfNoOcr") : t("searchablePdfHint")}
        >
          <Switch
            aria-label={t("searchablePdf")}
            checked={data?.searchable_pdf ?? false}
            disabled={!data || update.isPending}
            onChange={(on) =>
              update.mutate(
                { searchable_pdf: on },
                {
                  onSuccess: () => {
                    if (on && ocr && !data?.searchable_pdf) void askExisting();
                  },
                  onError: (e) => toast.error(tc("errorWithReason", { message: tc("saveFailed"), reason: errorMessage(e) })),
                },
              )
            }
          />
        </SettingsRow>
        <SettingsRow id="setting-searchable-existing" label={t("existing")} description={t("existingHint")}>
          <Button variant="outline" size="sm" disabled={!ocr || running || existing.pending} onClick={() => existing.run({ kind: "all" })}>
            {t("existingButton")}
          </Button>
        </SettingsRow>
        <div className="overflow-hidden rounded-md">
          <SearchableJobs />
        </div>
      </SettingsSection>
      <ScanFoldersSettings list={data?.scan_folders} />
      <FilesArchiveSettings />
      <FilesViewsSettings />
      <DocumentFieldsSettings />
    </SettingsPage>
  );
}
