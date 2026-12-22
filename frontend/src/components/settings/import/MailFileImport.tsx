"use client";

import { useRef, useState } from "react";
import { FolderOpen, HardDrive, Loader2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { AttachFromFilesDialog } from "@/components/files/AttachFromFilesDialog";
import { useFilesEnabled } from "@/hooks/useFiles";
import { mailImportKeys, useMailImports, useRemoveMailUpload } from "@/hooks/useMailImport";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { formatFileSize } from "@/lib/i18n/format";
import { resumableUpload, UploadAborted, uploadMailFile } from "@/lib/mailImportUpload";
import type { FileEntry } from "@/types/files";
import type { MailImportSourceBody } from "@/types/generated/MailImportSourceBody";
import type { MailImportUpload } from "@/types/generated/MailImportUpload";
import { MailImportJobList } from "./MailImportJobs";
import { MailImportPlan } from "./MailImportPlan";
import { ProgressBar } from "./ProgressBar";

/** The file sources the mail import reads. */
export type MailFileKind = "takeout" | "mbox" | "eml" | "pst";

/**
 * What the file picker offers. Thunderbird's mbox files have no extension,
 * so mbox takes any file; the server looks at the first bytes anyway.
 */
const ACCEPT: Record<MailFileKind, string | undefined> = {
  takeout: ".zip,.mbox,application/zip,application/mbox",
  mbox: undefined,
  eml: ".eml,.zip,message/rfc822,application/zip",
  pst: ".pst",
};

/** A file in Files that can be what `kind` reads. */
function fits(kind: MailFileKind, f: FileEntry): boolean {
  const n = f.name.toLowerCase();
  if (kind === "pst") return n.endsWith(".pst");
  if (kind === "eml") return n.endsWith(".eml") || n.endsWith(".zip");
  if (kind === "takeout") return n.endsWith(".zip") || n.endsWith(".mbox");
  return true;
}

/**
 * Mail from a file (a Takeout archive or its .mbox, any mbox, an .eml, an
 * Outlook .pst): from this device (sent in chunks with its progress, going
 * on where it stood when the same file is chosen again), from Files (read in
 * place) or from the server (put there by the administrator); then the plan
 * (folders, targets, room) and Start; the imports below with their progress.
 */
export function MailFileImport({ kind }: { kind: MailFileKind }) {
  const t = useTranslations("importExport.mailFile");
  const qc = useQueryClient();
  const files = useFilesEnabled();
  const list = useMailImports();
  const removeUpload = useRemoveMailUpload();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ source: MailImportSourceBody; name: string } | null>(null);
  const [sending, setSending] = useState<{ name: string; received: number; size: number; abort: AbortController } | null>(null);
  const [fromFiles, setFromFiles] = useState(false);
  const data = list.data;
  const unfinished = (data?.uploads ?? []).filter((u) => !u.complete);
  const sent = (data?.uploads ?? []).filter((u) => u.complete);

  const send = async (file: File) => {
    if (data && file.size > data.max_upload_bytes) {
      toast.error(t("tooLarge", { max: formatFileSize(data.max_upload_bytes) }));
      return;
    }
    const abort = new AbortController();
    const existing = resumableUpload(data?.uploads, file);
    setSending({ name: file.name, received: existing?.received ?? 0, size: file.size, abort });
    try {
      const u = await uploadMailFile(file, {
        existing,
        maxChunk: data?.max_chunk_bytes,
        signal: abort.signal,
        onProgress: (received, size) => setSending((s) => s && { ...s, received, size }),
      });
      setPicked({ source: { upload: u.id }, name: u.name });
    } catch (e) {
      // Stopped by the user, or broken off for good: what arrived stays, and choosing the file again goes on.
      if (!(e instanceof UploadAborted)) toast.error(t("uploadFailed", { error: errorMessage(e) }));
    } finally {
      setSending(null);
      void qc.invalidateQueries({ queryKey: mailImportKeys.list() });
    }
  };

  const use = (u: MailImportUpload) => setPicked({ source: { upload: u.id }, name: u.name });

  return (
    <div className="space-y-3" data-testid={`mail-file-import-${kind}`}>
      <p className="text-xs text-muted-foreground">{t(`hint.${kind}` as "hint.mbox")}</p>
      <input
        ref={input}
        type="file"
        accept={ACCEPT[kind]}
        className="hidden"
        aria-label={t("upload")}
        data-testid="mail-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void send(f);
        }}
      />
      {picked ? (
        <MailImportPlan key={JSON.stringify(picked.source)} source={picked.source} name={picked.name} onStarted={() => setPicked(null)} onCancel={() => setPicked(null)} />
      ) : sending ? (
        <div className="space-y-1" data-testid="mail-file-sending">
          <ProgressBar percent={sending.size > 0 ? Math.floor((sending.received / sending.size) * 100) : null} label={t("sending", { name: sending.name })} />
          <p className="text-xs text-muted-foreground" role="status">
            {t("sendingProgress", { name: sending.name, done: formatFileSize(sending.received), total: formatFileSize(sending.size) })}
          </p>
          <Button size="sm" variant="ghost" onClick={() => sending.abort.abort()}>
            {t("pauseUpload")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => input.current?.click()} data-testid="mail-file-upload">
            <Upload className="size-4" />
            {t("upload")}
          </Button>
          {files && (
            <Button size="sm" variant="outline" onClick={() => setFromFiles(true)} data-testid="mail-file-from-files">
              <FolderOpen className="size-4" />
              {t("fromFiles")}
            </Button>
          )}
          {data && <span className="self-center text-xs text-muted-foreground">{t("limit", { max: formatFileSize(data.max_upload_bytes) })}</span>}
        </div>
      )}
      {!picked && !sending && (unfinished.length > 0 || sent.length > 0 || (data?.server_files.length ?? 0) > 0) && (
        <ul className="m-0 list-none divide-y divide-border rounded-lg border border-border p-0 text-sm" data-testid="mail-file-earlier">
          {unfinished.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Upload className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{u.name}</span>
                <span className="block text-xs text-muted-foreground">{t("partly", { done: formatFileSize(u.received), total: formatFileSize(u.size) })}</span>
              </span>
              <Button size="sm" variant="outline" onClick={() => input.current?.click()} title={t("continueHint")}>
                {t("continue")}
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("removeNamed", { name: u.name })} onClick={() => removeUpload.mutate(u.id, { onError: (e) => toast.error(errorMessage(e)) })}>
                <X className="size-4" />
              </Button>
            </li>
          ))}
          {sent.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Upload className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{u.name}</span>
                <span className="block text-xs text-muted-foreground">{t("sent", { size: formatFileSize(u.size) })}</span>
              </span>
              <Button size="sm" variant="outline" onClick={() => use(u)}>
                {t("use")}
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("removeNamed", { name: u.name })} onClick={() => removeUpload.mutate(u.id, { onError: (e) => toast.error(errorMessage(e)) })}>
                <X className="size-4" />
              </Button>
            </li>
          ))}
          {(data?.server_files ?? []).map((f) => (
            <li key={`server-${f.name}`} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <HardDrive className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{f.name}</span>
                <span className="block text-xs text-muted-foreground">{t("onServer", { size: formatFileSize(f.size) })}</span>
              </span>
              <Button size="sm" variant="outline" onClick={() => setPicked({ source: { server: f.name }, name: f.name })}>
                {t("use")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {list.isLoading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      <MailImportJobList jobs={data?.jobs ?? []} />
      {fromFiles && (
        <AttachFromFilesDialog
          mode="pick"
          accept={(f) => fits(kind, f)}
          onClose={() => setFromFiles(false)}
          onAttach={([f]) => {
            setFromFiles(false);
            if (f) setPicked({ source: { file: f.id }, name: f.name });
          }}
        />
      )}
    </div>
  );
}
