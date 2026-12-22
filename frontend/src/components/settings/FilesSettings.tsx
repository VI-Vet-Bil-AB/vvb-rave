"use client";

import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useFilesSettings, useUpdateFilesSettings } from "@/hooks/useFiles";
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
 * a PDF), so only when asked for. Below it the *Scan folders*
 * (ScanFoldersSettings).
 */
export function FilesSettings() {
  const t = useTranslations("settings.files");
  const tc = useTranslations("common");
  const { data } = useFilesSettings();
  const update = useUpdateFilesSettings();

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
                { onError: (e) => toast.error(tc("errorWithReason", { message: tc("saveFailed"), reason: errorMessage(e) })) },
              )
            }
          />
        </SettingsRow>
      </SettingsSection>
      <ScanFoldersSettings list={data?.scan_folders} />
      <FilesArchiveSettings />
      <FilesViewsSettings />
      <DocumentFieldsSettings />
    </SettingsPage>
  );
}
