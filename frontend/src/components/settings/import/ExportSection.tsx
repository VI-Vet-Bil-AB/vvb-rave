"use client";

import { useState, type ReactNode } from "react";
import { Download, KeyRound } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { exportPath, type ExportFormat } from "@/components/contacts/ContactsImportExport";
import { DemoLocked, LOCKED_CLASS, useDemo } from "@/components/shared/DemoLocked";
import { useExportMbox } from "@/hooks/useExportMbox";
import { useFolders } from "@/hooks/useFolders";
import { useImportRequirements } from "@/hooks/useSettingsRequirements";
import { apiDownload } from "@/lib/api";
import { resolveFolderId } from "@/lib/folders";
import { decodeImapUtf7 } from "@/lib/imapUtf7";
import { EXPORT_KINDS, EXPORT_REQUIRES, exportTargetId, type ExportKind } from "@/lib/importSources";
import { useTranslations } from "@/lib/i18n";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsRow, SettingsSection, selectClass } from "../SettingsUi";
import { NotesExportButton } from "../TriliumImport";

/** Open another settings tab at one of its rows (Apps & access, PGP keys). */
function openRow(tab: string, id: string) {
  useUiStore.getState().setSettingsTab(tab);
  focusSettingsTarget(id);
}

/** A folder as one .mbox file: the same export as the folder's menu. */
function MailExport() {
  const t = useTranslations("importExport.export");
  const demo = useDemo();
  const qc = useQueryClient();
  const folders = (useFolders().data?.folders ?? []).filter((f) => !f.attributes.some((a) => a.toLowerCase() === "\\noselect"));
  const [folder, setFolder] = useState("");
  const exportMbox = useExportMbox();
  const chosen = folder || folders[0]?.name || "";
  const go = () => {
    try {
      void exportMbox({ kind: "folder", folder: resolveFolderId(qc, chosen) });
    } catch (e) {
      toast.error(String(e));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={t("folder")} value={chosen} onChange={(e) => setFolder(e.target.value)} className={`${selectClass} max-w-56`}>
        {folders.map((f) => (
          <option key={f.name} value={f.name}>
            {decodeImapUtf7(f.name)}
          </option>
        ))}
      </select>
      {demo ? (
        <DemoLocked reason="lockedJobs" note="popover">
          {(locked) => (
            <Button size="sm" variant="outline" className={LOCKED_CLASS} {...locked}>
              <Download className="size-4" />
              {t("mbox")}
            </Button>
          )}
        </DemoLocked>
      ) : (
        <Button size="sm" variant="outline" onClick={go} disabled={!chosen} data-testid="export-mbox">
          <Download className="size-4" />
          {t("mbox")}
        </Button>
      )}
    </div>
  );
}

function ContactsExport() {
  const t = useTranslations("contacts");
  const download = (format: ExportFormat) => apiDownload(exportPath(format), `contacts.${format}`).catch(() => {});
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => void download("vcf")} data-testid="export-contacts-vcf">
        <Download className="size-4" />
        {t("export.vcf")}
      </Button>
      <Button size="sm" variant="outline" onClick={() => void download("csv")} data-testid="export-contacts-csv">
        <Download className="size-4" />
        {t("export.csv")}
      </Button>
    </div>
  );
}

/**
 * Everything that can be taken out of Rave, one row per kind: mail as mbox,
 * contacts as vCard or CSV, notes as Markdown, and where apps copy calendars
 * and files from, and the PGP keys. What the server does not offer is left out.
 */
export function ExportSection() {
  const t = useTranslations("importExport.export");
  const has = useImportRequirements();
  const controls: Record<ExportKind, ReactNode> = {
    mail: <MailExport />,
    contacts: <ContactsExport />,
    calendars: (
      <Button size="sm" variant="outline" onClick={() => openRow("access", "setting-calendar-dav")}>
        {t("openAccess")}
      </Button>
    ),
    files: (
      <Button size="sm" variant="outline" onClick={() => openRow("access", "setting-files-webdav")}>
        {t("openAccess")}
      </Button>
    ),
    notes: <NotesExportButton />,
    pgp: (
      <Button size="sm" variant="outline" onClick={() => openRow("security", "setting-pgp-keys")}>
        <KeyRound className="size-4" />
        {t("openPgp")}
      </Button>
    ),
  };
  const kinds = EXPORT_KINDS.filter((k) => !EXPORT_REQUIRES[k] || has(EXPORT_REQUIRES[k]!));
  return (
    <SettingsSection id="setting-export" title={t("title")} description={t("description")}>
      {kinds.map((k) => (
        <SettingsRow key={k} id={exportTargetId(k)} label={t(`${k}.title` as "mail.title")} description={t(`${k}.description` as "mail.description")}>
          {controls[k]}
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
