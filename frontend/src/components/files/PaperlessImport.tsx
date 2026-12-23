"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, FolderOpen, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStartPaperlessImport } from "@/hooks/useFilesImport";
import { useFileList } from "@/hooks/useFiles";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import type { FilesImportView, PaperlessNames, PaperlessReport } from "@/types/files";
import { FolderPickerDialog } from "./FolderPickerDialog";
import { fileSize } from "./parts";

/*
 * Files → Import → Paperless-ngx (backend files_import/paperless.rs): the
 * server's address and an API token, the folder to import into and the
 * choices; a dry run reports what would come, writing nothing. The token
 * goes to the server once and never comes back.
 */

/** Today as YYYY-MM-DD (the user's day). */
function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The name of a folder of My files (for the chosen target). */
function FolderName({ id }: { id: number }) {
  const { data } = useFileList(id);
  const name = data?.path?.[data.path.length - 1]?.name;
  return <>{name ?? "…"}</>;
}

type PaperlessT = ReturnType<typeof useTranslations<"files.import.paperless">>;

/** Why starting failed, in the user's language (the server's codes of the start). */
function startError(t: PaperlessT, e: unknown): string {
  if (e instanceof ApiRequestError) {
    switch (e.code) {
      case "FILES_IMPORT_BAD_TOKEN":
        return t("errBadToken");
      case "FILES_IMPORT_FORBIDDEN":
        return t("errForbidden");
      case "FILES_IMPORT_URL_REFUSED":
        return t("errUrlRefused");
      case "FILES_IMPORT_NOT_PAPERLESS":
        return t("errNotPaperless");
      case "FILES_IMPORT_UNREACHABLE":
        return e.detail === "redirect" ? t("errRedirect") : t("errUnreachable", { reason: e.detail ?? e.serverMessage ?? "" });
      case "FILES_IMPORT_UNAVAILABLE":
        return t("notOffered");
      case "FILES_IMPORT_TOO_MANY":
        return t("errTooMany");
    }
  }
  return errorMessage(e);
}

/** Whether two addresses name the same server (as the server compares them, roughly). */
function sameServer(a: string, b: string | null | undefined): boolean {
  const norm = (u: string) => u.trim().replace(/\/+$/, "").replace(/\/api$/i, "").replace(/\/+$/, "").toLowerCase();
  return !!b && norm(a) === norm(b);
}

/** The form: address, token, folder, choices, Dry run and Import. */
export function PaperlessImportForm({ privateHosts, last }: { privateHosts: boolean; last?: FilesImportView }) {
  const t = useTranslations("files.import.paperless");
  const start = useStartPaperlessImport();
  const [url, setUrl] = useState(last?.source_url ?? "");
  const [token, setToken] = useState("");
  const [folder, setFolder] = useState<number | null>(null);
  // A new folder asked for, though the server was imported before.
  const [fresh, setFresh] = useState(false);
  const [picking, setPicking] = useState(false);
  const [archive, setArchive] = useState(last?.options?.archive_current ?? true);
  const [perType, setPerType] = useState(last?.options?.per_type ?? false);
  const [names, setNames] = useState<PaperlessNames>(last?.options?.names ?? "title");
  const ready = url.trim() !== "" && token.trim() !== "";
  // The server imported before: by default its import's folder again.
  const again = folder === null && !fresh && !!last?.root_name && sameServer(url, last.source_url);
  const go = (dry: boolean) =>
    start.mutate(
      {
        url: url.trim(),
        token: token.trim(),
        folder_id: folder,
        folder: folder === null ? t("folderName", { date: today() }) : undefined,
        new_folder: folder === null && !again ? true : undefined,
        archive_current: archive,
        per_type: perType,
        names,
        dry_run: dry,
      },
      {
        onSuccess: () => {
          if (!dry) setToken("");
        },
        onError: (e) => toast.error(startError(t, e)),
      },
    );
  return (
    <form
      className="space-y-2"
      data-testid="paperless-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) go(false);
      }}
    >
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <label className="block space-y-1 text-sm">
        <span>{t("url")}</span>
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://paperless.example.com" autoComplete="off" spellCheck={false} />
      </label>
      {!privateHosts && <p className="text-xs text-muted-foreground">{t("privateHint")}</p>}
      <label className="block space-y-1 text-sm">
        <span>{t("token")}</span>
        <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <p className="text-xs text-muted-foreground">{t("tokenHint")}</p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>{t("target")}</span>
        <span className="font-medium" data-testid="paperless-target">
          {folder !== null ? (
            <FolderName id={folder} />
          ) : again ? (
            t("lastFolder", { name: last?.root_name ?? "" })
          ) : (
            t("newFolder", { name: t("folderName", { date: today() }) })
          )}
        </span>
        <Button type="button" size="sm" variant="outline" onClick={() => setPicking(true)}>
          <FolderOpen className="size-4" />
          {t("chooseFolder")}
        </Button>
        {(folder !== null || again) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setFolder(null);
              setFresh(true);
            }}
          >
            {t("useNewFolder")}
          </Button>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} />
        {t("archiveCurrent")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={perType} onChange={(e) => setPerType(e.target.checked)} />
        {t("perType")}
      </label>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span>{t("names.label")}</span>
        <select className="rounded-md border border-input bg-background px-2 py-1 text-sm" value={names} onChange={(e) => setNames(e.target.value as PaperlessNames)}>
          {NAME_SCHEMES.map((n) => (
            <option key={n} value={n}>
              {t(`names.${NAME_KEYS[n]}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" disabled={!ready || start.isPending} onClick={() => go(true)}>
          {t("dryRun")}
        </Button>
        <Button type="submit" size="sm" disabled={!ready || start.isPending}>
          {start.isPending && <Loader2 className="size-4 animate-spin" />}
          {t("import")}
        </Button>
      </div>
      {picking && (
        <FolderPickerDialog
          title={t("chooseFolder")}
          confirmLabel={t("useThisFolder")}
          initial={folder}
          onPick={(f) => {
            setFolder(f);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          testId="paperless-folder-picker"
        />
      )}
    </form>
  );
}

const NAME_SCHEMES: PaperlessNames[] = ["title", "title_date", "date_correspondent_title"];
const NAME_KEYS = { title: "title", title_date: "titleDate", date_correspondent_title: "dateCorrespondentTitle" } as const;

const LEFT_OUT = [
  "documentlink",
  "unsupported_type",
  "kind_conflict",
  "no_options",
  "fuzzy",
  "auto",
  "too_many_words",
  "regex_unsupported",
  "limit",
  "unsupported_filter",
  "exists",
  "invalid",
  "deleted",
  "case_insensitive_here",
  "same_search",
  "search_exists",
  "name_exists",
] as const;
type LeftOutCode = (typeof LEFT_OUT)[number];

function isLeftOut(r: string | null | undefined): r is LeftOutCode {
  return !!r && (LEFT_OUT as readonly string[]).includes(r);
}

type Camel<S extends string> = S extends `${infer H}_${infer T}` ? `${H}${Capitalize<Camel<T>>}` : S;

type WhyKey = `why.${Camel<LeftOutCode>}`;

function why(t: (key: WhyKey) => string, r: string | null | undefined): string {
  if (!isLeftOut(r)) return r ?? "";
  return t(`why.${r.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}` as WhyKey);
}

/** A labelled list of names, shown when there are any. */
function Names({ label, items }: { label: string; items: ReactNode[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="font-medium text-foreground">{label}</p>
      <ul className="max-h-32 list-disc overflow-y-auto pl-4">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

/** What a dry run found, or what an import made and left out. */
export function PaperlessReportView({ job, report, onOpenFolder }: { job: FilesImportView; report: PaperlessReport; onOpenFolder?: (id: number) => void }) {
  const t = useTranslations("files.import.paperless");
  const [open, setOpen] = useState(job.dry_run);
  const dry = job.dry_run;
  const rulesMade = report.rules.filter((r) => r.created);
  const rulesLeft = report.rules.filter((r) => !r.created);
  const viewsMade = report.saved_views.filter((v) => v.created);
  const viewsLeft = report.saved_views.filter((v) => !v.created && v.reason);
  const viewsWould = report.saved_views.filter((v) => !v.created && !v.reason);
  const named = (label: string, n: { total: number; new: string[] }) =>
    n.new.length > 0 ? <Names label={t(dry ? "wouldCreate" : "created", { what: label, count: n.new.length })} items={n.new} /> : null;
  return (
    <div className="space-y-1 text-xs text-muted-foreground" data-testid="paperless-report">
      {dry && (
        <p role="status">
          {t("dryDocuments", { count: report.documents, already: report.already_imported, size: fileSize(report.bytes), archive: report.with_archive, notes: report.notes })}
        </p>
      )}
      {dry && (
        <p>
          {t("dryNames", { names: t(`names.${NAME_KEYS[report.names ?? "title"]}`), count: report.name_collisions ?? 0 })}
          {(report.name_examples ?? []).length > 0 && ` ${t("dryNameExamples", { names: (report.name_examples ?? []).join(", ") })}`}
        </p>
      )}
      {dry && <p>{t("dryContent")}</p>}
      {!dry && (report.matched_existing ?? 0) > 0 && <p>{t("matchedExisting", { count: report.matched_existing })}</p>}
      {!dry && (report.also_elsewhere ?? 0) > 0 && (
        <div data-testid="paperless-elsewhere">
          <p>{t("alsoElsewhere", { count: report.also_elsewhere })}</p>
          <ul className="max-h-32 list-disc overflow-y-auto pl-4">
            {(report.elsewhere ?? []).map((e) => {
              const where = e.other_folder || t("myFiles");
              return (
                <li key={e.file_id}>
                  {t("elsewhereItem", { title: e.title, name: e.other_name })}{" "}
                  {e.other_folder_id !== null && onOpenFolder ? (
                    <button type="button" className="underline underline-offset-2" onClick={() => onOpenFolder(e.other_folder_id as number)}>
                      {where}
                    </button>
                  ) : (
                    where
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!dry && (report.renamed ?? 0) > 0 && <p>{t("renamed", { count: report.renamed })}</p>}
      <button type="button" className="inline-flex items-center gap-1 underline underline-offset-2" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {t("details")}
      </button>
      {open && (
        <div className="space-y-2 rounded border border-border bg-background p-2">
          {named(t("tags"), report.tags)}
          {named(t("correspondents"), report.correspondents)}
          {named(t("types"), report.types)}
          {named(t("fields"), report.fields)}
          <Names label={t("fieldsLeftOut")} items={report.fields_left_out.map((f) => `${f.name} — ${why(t, f.reason)}${f.detail ? ` (${f.detail})` : ""}`)} />
          <Names label={t("asnConflicts")} items={report.asn_conflicts.map((a) => t("asnConflict", { asn: a.asn, title: a.title, other: a.other }))} />
          <Names label={t("valuesSkipped")} items={report.values_skipped.map((v) => `${v.title} — ${v.field}: ${v.why}`)} />
          <Names label={t("archiveSkipped")} items={report.archive_skipped} />
          <Names label={dry ? t("rulesWould") : t("rulesMade")} items={(dry ? report.rules.filter((r) => !r.reason || r.reason === "case_insensitive_here") : rulesMade).map((r) => (r.reason ? `${r.name} (${why(t, r.reason)})` : r.name))} />
          <Names
            label={t("rulesLeftOut")}
            items={rulesLeft.filter((r) => r.reason && r.reason !== "case_insensitive_here").map((r) => `${r.name} — ${why(t, r.reason)}`)}
          />
          <Names label={dry ? t("viewsWould") : t("viewsMade")} items={(dry ? viewsWould : viewsMade).map((v) => `${v.name}: ${v.query ?? ""}`)} />
          <Names label={t("viewsLeftOut")} items={viewsLeft.map((v) => `${v.name} — ${why(t, v.reason)}${v.detail ? ` (${v.detail})` : ""}`)} />
          <Names label={t("storagePaths")} items={report.storage_paths} />
          <Names label={t("notReadable")} items={report.not_readable} />
          <Names label={t("nestedTags")} items={report.nested_tags ?? []} />
          {!dry && rulesMade.length > 0 && <p>{t("rulesOff")}</p>}
        </div>
      )}
    </div>
  );
}
