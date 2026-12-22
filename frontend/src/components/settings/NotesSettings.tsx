"use client";

import { useTranslations } from "@/lib/i18n";
import { FeatureImportExport } from "./import/FeatureImportExport";
import { SettingsPage, SettingsSection } from "./SettingsUi";
import { NotesExportButton, TriliumImport } from "./TriliumImport";

/** Settings → Notes: bring notes in from Trilium, take them all out as Markdown. */
export function NotesSettings() {
  const t = useTranslations("notes.import");
  const ts = useTranslations("settings.notes");
  return (
    <SettingsPage title={ts("title")} description={ts("description")}>
      <SettingsSection id="setting-notes-import" title={t("title")} description={t("description")} card={false}>
        <TriliumImport />
      </SettingsSection>
      <SettingsSection id="setting-notes-export" title={ts("exportTitle")} description={ts("exportDescription")} card={false}>
        <NotesExportButton />
      </SettingsSection>
      <FeatureImportExport feature="notes" />
    </SettingsPage>
  );
}
