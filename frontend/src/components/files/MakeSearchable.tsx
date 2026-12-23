"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Loader2, ScanSearch, ScanText, X } from "lucide-react";
import { AlertDialog } from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/button";
import {
  searchablePercent,
  useDismissSearchable,
  useReadAgain,
  useResumeSearchable,
  useSearchableCheck,
  useSearchableJobs,
  useStartSearchable,
  useStopSearchable,
} from "@/hooks/useSearchable";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import type { FileEntry, SearchableCounts, SearchableJob, SearchableScope } from "@/types/files";
import type { FileAction } from "./FileTable";

/*
 * *Make searchable* on files already in Files (backend
 * files/searchable_job.rs): the ⋯ and selection actions, the folder
 * question (with its subfolders or not), and the job's progress and summary.
 * Kept apart from FilesPanel, which only places them.
 */

/** Start a job, with a toast either way. */
export function useStartSearchableJob() {
  const t = useTranslations("files.searchable");
  const tc = useTranslations("common");
  const start = useStartSearchable();
  return {
    pending: start.isPending,
    run: (scope: SearchableScope, onDone?: () => void) =>
      start.mutate(scope, {
        onSuccess: () => {
          toast.success(t("started"));
          onDone?.();
        },
        onError: (e) => toast.error(tc("errorWithReason", { message: t("startFailed"), reason: errorMessage(e) })),
      }),
  };
}

/** *Read the text again* on files, with a toast either way. */
export function useReadAgainAction() {
  const t = useTranslations("files.searchable");
  const tc = useTranslations("common");
  const read = useReadAgain();
  return {
    pending: read.isPending,
    run: (ids: number[]) =>
      read.mutate(ids, {
        onSuccess: () => toast.success(t("readAgainStarted")),
        onError: (e) => toast.error(tc("errorWithReason", { message: t("readAgainFailed"), reason: errorMessage(e) })),
      }),
  };
}

/**
 * The actions for the items listed: *Make searchable* on a file it does
 * something for, on a selection with such a file (or a folder), and *Make
 * scans in this folder searchable* on a folder (asked with or without its
 * subfolders). *Read the text again* on scans and pictures, made
 * searchable or not, with text or not (the OCR runs again). Nothing
 * without the server's OCR.
 */
export function useMakeSearchable(items: FileEntry[], enabled = true) {
  const t = useTranslations("files.searchable");
  const jobs = useSearchableJobs(enabled);
  const ocr = jobs.data?.ocr ?? false;
  const ids = items.filter((i) => i.kind === "file" && i.trashed_at === null).map((i) => i.id);
  const { candidates, rereadable } = useSearchableCheck(ids, enabled && ocr);
  const { run } = useStartSearchableJob();
  const readAgain = useReadAgainAction();
  const [folder, setFolder] = useState<{ id: number | null; name: string } | null>(null);

  const icon = <ScanText className="size-4" />;
  const fileAction = (item: FileEntry): FileAction | null =>
    ocr && candidates.has(item.id) ? { key: "searchable", label: t("make"), icon, onSelect: () => run({ kind: "files", ids: [item.id] }) } : null;
  const folderAction = (item: { id: number | null; name: string; kind?: string; trashed_at?: number | null }): FileAction | null =>
    ocr && (item.kind ?? "folder") === "folder" && !item.trashed_at
      ? { key: "searchable-folder", label: t("makeFolder"), icon, onSelect: () => setFolder({ id: item.id, name: item.name }) }
      : null;
  const selectionAction = (selected: FileEntry[]): FileAction | null => {
    if (!ocr || !selected.some((i) => candidates.has(i.id) || i.kind === "folder")) return null;
    return { key: "searchable", label: t("make"), icon, onSelect: () => run({ kind: "files", ids: selected.map((i) => i.id) }) };
  };
  const readIcon = <ScanSearch className="size-4" />;
  const readAgainAction = (item: FileEntry): FileAction | null =>
    ocr && rereadable.has(item.id) ? { key: "read-again", label: t("readAgain"), icon: readIcon, onSelect: () => readAgain.run([item.id]) } : null;
  const selectionReadAgainAction = (selected: FileEntry[]): FileAction | null => {
    const ids = selected.filter((i) => rereadable.has(i.id)).map((i) => i.id);
    return ocr && ids.length > 0 ? { key: "read-again", label: t("readAgain"), icon: readIcon, onSelect: () => readAgain.run(ids) } : null;
  };
  const dialog = folder && <FolderQuestion folder={folder} onClose={() => setFolder(null)} />;
  return { candidates, rereadable, fileAction, folderAction, selectionAction, readAgainAction, selectionReadAgainAction, dialog };
}

/** *Make scans in this folder searchable*: with its subfolders or not. */
function FolderQuestion({ folder, onClose }: { folder: { id: number | null; name: string }; onClose: () => void }) {
  const t = useTranslations("files.searchable");
  const [subfolders, setSubfolders] = useState(true);
  const start = useStartSearchableJob();
  return (
    <AlertDialog
      title={t("folderTitle", { name: folder.name })}
      description={t("folderText")}
      confirmLabel={t("make")}
      pending={start.pending}
      onCancel={onClose}
      onConfirm={() => start.run({ kind: "folder", id: folder.id, subfolders }, onClose)}
      testId="searchable-folder-dialog"
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={subfolders} onChange={(e) => setSubfolders(e.target.checked)} />
        {t("subfolders")}
      </label>
    </AlertDialog>
  );
}

/** "3 made searchable · 5 already had text · …": only what happened. */
function CountsSummary({ counts: c }: { counts: SearchableCounts }) {
  const t = useTranslations("files.searchable");
  const parts = [
    t("counts.made", { count: c.made }),
    c.already_text > 0 && t("counts.alreadyText", { count: c.already_text }),
    c.not_readable > 0 && t("counts.notReadable", { count: c.not_readable }),
    c.too_large > 0 && t("counts.tooLarge", { count: c.too_large }),
    c.quota_full > 0 && t("counts.quotaFull", { count: c.quota_full }),
    c.failed > 0 && t("counts.failed", { count: c.failed }),
  ];
  return <>{parts.filter(Boolean).join(" · ")}</>;
}

function JobRow({ job }: { job: SearchableJob }) {
  const t = useTranslations("files.searchable");
  const stop = useStopSearchable();
  const resume = useResumeSearchable();
  const dismiss = useDismissSearchable();
  const running = job.state === "running";
  const where = job.title ? t("in", { name: job.title }) : "";
  let headline: ReactNode;
  if (running) headline = job.cancel_requested ? t("stopping") : t("running", { done: job.done, total: job.total });
  else if (job.state === "done") headline = t("done");
  else if (job.state === "failed") headline = t("failed", { error: job.error ?? "" });
  else headline = t("stopped", { done: job.done, total: job.total });
  return (
    <div className="flex flex-col gap-1 border-b border-border bg-muted/40 px-3 py-2 text-sm sm:px-4" data-testid="searchable-job">
      <div className="flex items-center gap-2">
        {running ? <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <ScanText className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        {/* The live region is the headline only: not the buttons, nor the counts. */}
        <span className="min-w-0 flex-1 truncate font-medium" role="status" data-testid="searchable-job-headline">
          {headline}
          {where && <span className="font-normal text-muted-foreground"> · {where}</span>}
        </span>
        {running && !job.cancel_requested && (
          <Button variant="ghost" size="xs" disabled={stop.isPending} onClick={() => stop.mutate(job.id)}>
            {t("stop")}
          </Button>
        )}
        {(job.state === "cancelled" || job.state === "failed") && (
          <Button variant="ghost" size="xs" disabled={resume.isPending} onClick={() => resume.mutate(job.id)}>
            {t("resume")}
          </Button>
        )}
        {job.state === "done" && job.counts.failed > 0 && (
          <Button variant="ghost" size="xs" disabled={resume.isPending} onClick={() => resume.mutate(job.id)}>
            {t("retryFailed")}
          </Button>
        )}
        {!running && (
          <Button variant="ghost" size="icon-sm" aria-label={t("dismiss")} title={t("dismiss")} disabled={dismiss.isPending} onClick={() => dismiss.mutate(job.id)}>
            <X className="size-4" />
          </Button>
        )}
      </div>
      {running && (
        <div className="h-1 overflow-hidden rounded bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={searchablePercent(job)} aria-label={t("progress")}>
          <div className="h-full bg-primary transition-[width]" style={{ width: `${searchablePercent(job)}%` }} />
        </div>
      )}
      <p className="text-xs text-muted-foreground" data-testid="searchable-job-counts">
        <CountsSummary counts={job.counts} />
      </p>
    </div>
  );
}

/** The newest *Make searchable* job, while it runs and until dismissed. */
export function SearchableJobs({ enabled = true }: { enabled?: boolean }) {
  const { data } = useSearchableJobs(enabled);
  const job = data?.jobs[0];
  if (!job) return null;
  return <JobRow job={job} />;
}
