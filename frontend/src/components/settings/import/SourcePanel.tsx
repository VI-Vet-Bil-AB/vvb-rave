"use client";

import { Fragment, type ReactNode } from "react";
import { ArrowRight, CalendarDays, Contact, FolderOpen, KeyRound, Mail, NotebookPen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ImportJobCard, TakeoutUpload } from "@/components/files/FilesImport";
import { PaperlessImportForm } from "@/components/files/PaperlessImport";
import { DemoNote, useDemo } from "@/components/shared/DemoLocked";
import { useFilesImports } from "@/hooks/useFilesImport";
import { useImportRequirements } from "@/hooks/useSettingsRequirements";
import { importTargetId, openImport, SOURCES, type ImportPart, type ImportSource } from "@/lib/importSources";
import { translate, useTranslations } from "@/lib/i18n";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsSection } from "../SettingsUi";
import { TriliumImport } from "../TriliumImport";
import { AccountMailImports, DavSync, DriveImports, GoogleSync, MicrosoftCalendars } from "./AccountImports";
import { ContactsFileImport } from "./ContactsFileImport";
import { IcsImport } from "./IcsImport";
import { MailFileImport } from "./MailFileImport";
import { SourceIcon } from "./SourceIcon";

const PART_ICONS: Record<ImportPart, ReactNode> = {
  mail: <Mail className="size-4" />,
  contacts: <Contact className="size-4" />,
  calendars: <CalendarDays className="size-4" />,
  files: <FolderOpen className="size-4" />,
  notes: <NotebookPen className="size-4" />,
  keys: <KeyRound className="size-4" />,
};

/** One line of a source's checklist: what comes over, and the way to bring it. */
function Part({ part, note, children }: { part: ImportPart; note?: string; children: ReactNode }) {
  const t = useTranslations("importExport.part");
  return (
    <li className="space-y-2 p-4" data-testid="import-part" data-part={part}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          {PART_ICONS[part]}
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h4 className="text-sm font-medium">{t(part)}</h4>
            {note && <p className="text-xs text-muted-foreground">{note}</p>}
          </div>
          {children}
        </div>
      </div>
    </li>
  );
}

/** A way to another source (a Takeout archive instead, a .pst file). */
function SeeAlso({ source, label }: { source: ImportSource; label: string }) {
  return (
    <Button size="sm" variant="link" className="h-auto px-0" onClick={() => openImport(source)} data-testid="import-see-also" data-source={source}>
      {label}
      <ArrowRight className="size-3.5" />
    </Button>
  );
}

/** A Takeout archive's Drive into Files: the same upload as Files → Import, with its imports. */
function FilesTakeout() {
  const demo = useDemo();
  const imports = useFilesImports(!demo);
  if (demo) return <DemoNote text={translate("demo")("lockedUploads")} />;
  const jobs = (imports.data?.jobs ?? []).filter((j) => j.kind === "takeout");
  return (
    <div className="space-y-2">
      <TakeoutUpload maxBytes={imports.data?.max_archive_bytes ?? 2 * 1024 * 1024 * 1024} />
      {jobs.map((j) => (
        <ImportJobCard key={j.id} job={j} />
      ))}
    </div>
  );
}

/** A Paperless-ngx server's documents into Files: the same form as Files → Import, with its imports. */
function FilesPaperless() {
  const demo = useDemo();
  const t = useTranslations("files.import.paperless");
  const imports = useFilesImports(!demo);
  if (demo) return <DemoNote text={translate("demo")("lockedServers")} />;
  // Mounted once the imports are known, so the last address fills it.
  if (!imports.data) return null;
  if (!imports.data.paperless) return <p className="text-xs text-muted-foreground">{t("notOffered")}</p>;
  const jobs = imports.data.jobs.filter((j) => j.kind === "paperless");
  return (
    <div className="space-y-2">
      <PaperlessImportForm privateHosts={imports.data.paperless_private_hosts} last={jobs.find((j) => !j.dry_run)} />
      {jobs.map((j) => (
        <ImportJobCard key={j.id} job={j} />
      ))}
    </div>
  );
}

/** PGP keys are imported (and their public part exported) in their section of Security. */
function PgpKeysLink() {
  const t = useTranslations("importExport");
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        useUiStore.getState().setSettingsTab("security");
        focusSettingsTarget("setting-pgp-keys");
      }}
      data-testid="import-open-pgp"
    >
      <KeyRound className="size-4" />
      {t("openPgp")}
    </Button>
  );
}

/**
 * The checklist of one source: each kind of data it can bring over (mail,
 * contacts, calendars, files, notes, keys), with the flow that brings it:
 * the same ones as on the account cards, in Files, Contacts and Notes.
 * Parts whose feature is off on this server are left out.
 */
export function SourcePanel({ source }: { source: ImportSource }) {
  const t = useTranslations("importExport");
  const has = useImportRequirements();
  const mailFiles = has("mail_files");
  const files = has("files");
  const parts = SOURCES[source].parts;
  const name = t(`source.${source}.name` as "source.gmail.name");

  const rows: Partial<Record<ImportPart, ReactNode>> = {};
  switch (source) {
    case "gmail":
      rows.mail = (
        <Part part="mail" note={t("note.gmailMail")}>
          <AccountMailImports provider="google" choice="gmail" />
          {has("takeout") && <SeeAlso source="takeout" label={t("seeAlso.takeout")} />}
        </Part>
      );
      rows.contacts = (
        <Part part="contacts" note={t("note.googleContacts")}>
          <GoogleSync part="contacts" />
        </Part>
      );
      rows.calendars = (
        <Part part="calendars" note={t("note.googleCalendars")}>
          <GoogleSync part="calendars" />
        </Part>
      );
      if (files)
        rows.files = (
          <Part part="files" note={t("note.drive")}>
            <DriveImports />
          </Part>
        );
      break;
    case "outlook":
      rows.mail = (
        <Part part="mail" note={t("note.outlookMail")}>
          <AccountMailImports provider="microsoft" choice="microsoft" />
          {mailFiles && <SeeAlso source="pst" label={t("seeAlso.pst")} />}
        </Part>
      );
      rows.calendars = (
        <Part part="calendars" note={t("note.outlookCalendars")}>
          <MicrosoftCalendars />
        </Part>
      );
      rows.contacts = (
        <Part part="contacts" note={t("note.outlookContacts")}>
          <ContactsFileImport kind="csv" />
        </Part>
      );
      break;
    case "imap":
      rows.mail = (
        <Part part="mail" note={t("note.imapMail")}>
          <AccountMailImports provider="generic" choice="imap" />
          {mailFiles && <SeeAlso source="mbox" label={t("seeAlso.mbox")} />}
        </Part>
      );
      rows.contacts = (
        <Part part="contacts" note={t("note.dav")}>
          <DavSync />
        </Part>
      );
      rows.calendars = (
        <Part part="calendars" note={t("note.dav")}>
          <DavSync />
        </Part>
      );
      break;
    case "takeout":
      if (mailFiles)
        rows.mail = (
          <Part part="mail" note={t("note.takeoutMail")}>
            <MailFileImport kind="takeout" />
          </Part>
        );
      if (files)
        rows.files = (
          <Part part="files" note={t("note.takeoutFiles")}>
            <FilesTakeout />
          </Part>
        );
      rows.contacts = (
        <Part part="contacts" note={t("note.takeoutContacts")}>
          <ContactsFileImport kind="vcf" />
        </Part>
      );
      rows.calendars = (
        <Part part="calendars" note={t("note.takeoutCalendars")}>
          <IcsImport />
        </Part>
      );
      break;
    case "drive":
      rows.files = (
        <Part part="files">
          <DriveImports />
        </Part>
      );
      break;
    case "paperless":
      rows.files = (
        <Part part="files" note={t("note.paperless")}>
          <FilesPaperless />
        </Part>
      );
      break;
    case "mbox":
    case "eml":
    case "pst":
      rows.mail = (
        <Part part="mail">
          <MailFileImport kind={source} />
        </Part>
      );
      break;
    case "vcf":
    case "csv":
      rows.contacts = (
        <Part part="contacts">
          <ContactsFileImport kind={source} />
        </Part>
      );
      break;
    case "ics":
      rows.calendars = (
        <Part part="calendars">
          <IcsImport />
        </Part>
      );
      break;
    case "trilium":
      rows.notes = (
        <Part part="notes" note={t("note.trilium")}>
          <TriliumImport />
        </Part>
      );
      break;
    case "pgp":
      rows.keys = (
        <Part part="keys" note={t("note.pgp")}>
          <PgpKeysLink />
        </Part>
      );
      break;
  }

  return (
    <SettingsSection id={importTargetId(source)} title={t("fromSource", { name })} description={t(`source.${source}.intro` as "source.gmail.intro")} card={false}>
      <div className="rounded-lg border border-border" data-testid="import-source-panel" data-source={source}>
        <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground">
          <SourceIcon source={source} />
          {t("checklist")}
        </div>
        <ul className="m-0 list-none divide-y divide-border p-0">{parts.map((p) => <Fragment key={p}>{rows[p]}</Fragment>)}</ul>
      </div>
    </SettingsSection>
  );
}
