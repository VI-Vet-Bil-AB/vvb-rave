import type { SettingsRequirement } from "@/lib/settingsRegistry";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";

/**
 * Settings → Import & export: where data comes from (the sources, picked
 * first) and what can be taken out (the exports). Every source and export
 * has an entry in the settings search (settingsRegistry) whose id is
 * `importTargetId(source)` / `exportTargetId(kind)`, so a search for "pst"
 * or "takeout" opens the page at that source; the tests check none is
 * missing.
 */
export const IMPORT_SOURCES = ["gmail", "outlook", "imap", "takeout", "drive", "paperless", "mbox", "eml", "pst", "vcf", "csv", "ics", "trilium", "pgp"] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

export const EXPORT_KINDS = ["mail", "contacts", "calendars", "files", "notes", "pgp"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

/** What a source can bring over: one line of its checklist each. */
export type ImportPart = "mail" | "contacts" | "calendars" | "files" | "notes" | "keys";

/** The features whose settings list their import and export choices. */
export type ImportFeature = "mail" | "calendar" | "contacts" | "files" | "notes";

export interface SourceDef {
  id: ImportSource;
  /** How the picker groups it: an account you sign in to, an archive, a file. */
  group: "accounts" | "archives" | "files";
  parts: ImportPart[];
  /** What the server must have for it to be offered (as the settings search). */
  requires?: SettingsRequirement;
}

export const SOURCES: Record<ImportSource, SourceDef> = {
  gmail: { id: "gmail", group: "accounts", parts: ["mail", "contacts", "calendars", "files"], requires: "fetch_accounts" },
  outlook: { id: "outlook", group: "accounts", parts: ["mail", "calendars", "contacts"], requires: "fetch_accounts" },
  imap: { id: "imap", group: "accounts", parts: ["mail", "contacts", "calendars"], requires: "fetch_accounts" },
  takeout: { id: "takeout", group: "archives", parts: ["mail", "files", "contacts", "calendars"], requires: "takeout" },
  drive: { id: "drive", group: "archives", parts: ["files"], requires: "files" },
  paperless: { id: "paperless", group: "accounts", parts: ["files"], requires: "files" },
  trilium: { id: "trilium", group: "archives", parts: ["notes"], requires: "notebook" },
  mbox: { id: "mbox", group: "files", parts: ["mail"], requires: "mail_files" },
  eml: { id: "eml", group: "files", parts: ["mail"], requires: "mail_files" },
  pst: { id: "pst", group: "files", parts: ["mail"], requires: "mail_files" },
  vcf: { id: "vcf", group: "files", parts: ["contacts"] },
  csv: { id: "csv", group: "files", parts: ["contacts"] },
  ics: { id: "ics", group: "files", parts: ["calendars"] },
  pgp: { id: "pgp", group: "files", parts: ["keys"], requires: "pgp" },
};

/** What each export needs on the server. */
export const EXPORT_REQUIRES: Partial<Record<ExportKind, SettingsRequirement>> = {
  calendars: "calendar_dav",
  files: "files_webdav",
  notes: "notebook",
  pgp: "pgp",
};

/** Each feature's sources and exports, as its settings tab lists them. */
export const FEATURE_IMPORTS: Record<ImportFeature, { sources: ImportSource[]; exports: ExportKind[] }> = {
  mail: { sources: ["gmail", "outlook", "imap", "takeout", "mbox", "eml", "pst"], exports: ["mail"] },
  calendar: { sources: ["ics", "gmail", "outlook", "takeout"], exports: ["calendars"] },
  contacts: { sources: ["vcf", "csv", "gmail", "takeout"], exports: ["contacts"] },
  files: { sources: ["drive", "takeout", "paperless"], exports: ["files"] },
  notes: { sources: ["trilium"], exports: ["notes"] },
};

export const isImportSource = (s: string | null | undefined): s is ImportSource => !!s && (IMPORT_SOURCES as readonly string[]).includes(s);

/** The id a settings-search entry points at to open the page at `source` ("setting-import" for the page alone). */
export const importTargetId = (source?: ImportSource) => (source ? `setting-import-${source}` : "setting-import");

/** The id of an export's row (and of its settings-search entry). */
export const exportTargetId = (kind: ExportKind) => `setting-export-${kind}`;

/** The source a target id names, if it is one. */
export function sourceOfTarget(id: string | null | undefined): ImportSource | null {
  const prefix = `${importTargetId()}-`;
  if (!id?.startsWith(prefix)) return null;
  const s = id.slice(prefix.length);
  return isImportSource(s) ? s : null;
}

/** The page's own state in the URL: `#/settings/import?source=pst`. */
export function importQuery(source: ImportSource | null): string {
  return source ? new URLSearchParams({ source }).toString() : "";
}

export function sourceOfQuery(query: string | null | undefined): ImportSource | null {
  const s = new URLSearchParams(query ?? "").get("source");
  return isImportSource(s) ? s : null;
}

/** Settings (from another place, as the Files import does), at Import & export with its state. */
function showImport(query: string): void {
  const ui = useUiStore.getState();
  if (ui.viewMode !== "settings") ui.setViewMode("settings");
  ui.setSettingsTabQuery("import", query);
}

/** Open Settings → Import & export at a source (or at the top). */
export function openImport(source?: ImportSource): void {
  showImport(importQuery(source ?? null));
  focusSettingsTarget(importTargetId(source));
}

/** Open Settings → Import & export at an export. */
export function openExport(kind: ExportKind): void {
  showImport("");
  focusSettingsTarget(exportTargetId(kind));
}
