"use client";

import { Loader2, Play, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  mailImportPercent,
  useMailImportJob,
  useRemoveMailImport,
  useResumeMailImport,
  useStopMailImport,
} from "@/hooks/useMailImport";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { formatDateTime, formatFileSize, formatNumber } from "@/lib/i18n/format";
import type { MailImportCounts } from "@/types/generated/MailImportCounts";
import type { MailImportJob } from "@/types/generated/MailImportJob";
import { StatusBadge } from "../SettingsUi";
import { ProgressBar } from "./ProgressBar";

/** The counts worth a word, in this order (zeros left out). */
const COUNTS = ["imported", "already_here", "deleted_here", "drafts", "spam_trash", "chats", "deleted", "not_mail", "too_large", "failed"] as const satisfies readonly (keyof MailImportCounts)[];

const COUNT_KEYS = {
  imported: "countImported",
  already_here: "countAlreadyHere",
  deleted_here: "countDeletedHere",
  drafts: "countDrafts",
  spam_trash: "countSpamTrash",
  chats: "countChats",
  deleted: "countDeleted",
  not_mail: "countNotMail",
  too_large: "countTooLarge",
  failed: "countFailed",
} as const;

const STATE_TONE = { running: "ok", done: "ok", failed: "error", cancelled: "warn" } as const;

/** What an import brought (or, counting only, would bring). */
export function MailImportSummary({ job }: { job: MailImportJob }) {
  const t = useTranslations("importExport.mailFile");
  const shown = COUNTS.filter((k) => job.counts[k] > 0 || k === "imported");
  return (
    <p className="text-xs text-muted-foreground" data-testid="mail-import-counts">
      {shown.map((k) => t(COUNT_KEYS[k], { count: job.counts[k] })).join(" · ")}
    </p>
  );
}

/**
 * One mail import from a file: its progress while it runs (asked every two
 * seconds: the server sends no event for it), what it brought, why it
 * stopped, and Stop, Resume and Remove.
 */
export function MailImportJobCard({ job: listed }: { job: MailImportJob }) {
  const t = useTranslations("importExport.mailFile");
  const polled = useMailImportJob(listed.id, listed.state === "running");
  const job = polled.data && polled.data.id === listed.id ? polled.data : listed;
  const stop = useStopMailImport();
  const resume = useResumeMailImport();
  const remove = useRemoveMailImport();
  const running = job.state === "running";
  const percent = mailImportPercent(job);
  const failed = (e: unknown) => toast.error(errorMessage(e));
  const tone = STATE_TONE[job.state as keyof typeof STATE_TONE] ?? "muted";
  return (
    <li className="space-y-2 px-4 py-3" data-testid="mail-import-job" data-state={job.state}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{job.source.name}</span>
        {job.dry_run && <StatusBadge tone="muted">{t("dryRun")}</StatusBadge>}
        <StatusBadge tone={tone}>{t(`state.${job.state}` as "state.running", {})}</StatusBadge>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(`format.${job.format}` as "format.mbox")} · {t(`from.${job.source.kind}` as "from.upload")} · {formatDateTime(job.created_at)}
        {job.prefix ? ` · ${t("underPrefix", { prefix: job.prefix })}` : ""}
      </p>
      {running && (
        <div className="space-y-1">
          <ProgressBar percent={percent} label={t("progressLabel", { name: job.source.name })} />
          <p className="text-xs text-muted-foreground" role="status">
            {job.total > 0
              ? t("progressMessages", { done: formatNumber(job.processed), total: formatNumber(job.total) })
              : job.bytes_total > 0
                ? t("progressBytes", { done: formatFileSize(job.bytes_done), total: formatFileSize(job.bytes_total), count: job.processed })
                : t("progressCount", { count: job.processed })}
            {job.current ? ` · ${t("reading", { folder: job.current })}` : ""}
            {job.cancel_requested ? ` · ${t("stopping")}` : ""}
          </p>
        </div>
      )}
      <MailImportSummary job={job} />
      {job.error && <p className={running ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{job.error}</p>}
      {job.failures.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("failures", { count: job.failures.length })}</summary>
          <ul className="mt-1 list-disc pl-5">
            {job.failures.map((f, i) => (
              <li key={i}>
                {f.folder}: {f.error}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        {running && (
          <Button size="sm" variant="outline" disabled={stop.isPending || job.cancel_requested} onClick={() => stop.mutate(job.id, { onError: failed })}>
            <Square className="size-3.5" />
            {t("stop")}
          </Button>
        )}
        {(job.state === "cancelled" || job.state === "failed") && (
          <Button size="sm" variant="outline" disabled={resume.isPending} onClick={() => resume.mutate(job.id, { onError: failed })}>
            {resume.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
            {t("resume")}
          </Button>
        )}
        {!running && (
          <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(job.id, { onError: failed })} aria-label={t("removeNamed", { name: job.source.name })}>
            <X className="size-3.5" />
            {t("remove")}
          </Button>
        )}
      </div>
    </li>
  );
}

/** The mail imports from files, newest first. */
export function MailImportJobList({ jobs }: { jobs: MailImportJob[] }) {
  if (jobs.length === 0) return null;
  const sorted = [...jobs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <ul className="m-0 list-none divide-y divide-border rounded-lg border border-border p-0" data-testid="mail-import-jobs">
      {sorted.map((j) => (
        <MailImportJobCard key={j.id} job={j} />
      ))}
    </ul>
  );
}
