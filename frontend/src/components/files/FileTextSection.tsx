"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ChevronRight, Copy, ScanSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFileText } from "@/hooks/useSearchable";
import { copyText } from "@/lib/clipboard";
import { errorMessage } from "@/lib/apiErrors";
import { formatDateTime } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { fileSize } from "./parts";
import { useReadAgainAction } from "./MakeSearchable";

/**
 * The *Text* section of a file's details: the text the Files search read
 * from it (a document's text, a PDF's text layer, the OCR of a scan or a
 * picture), `GET /api/files/{id}/text`. Closed at first and fetched when
 * opened; asked again while it waits to be read. *Read again* (the OCR
 * runs again, no PDF is made) on scans and pictures, in its header.
 * `path`: where the text is instead (a share's file for its recipient,
 * who cannot read it again).
 */
export function FileTextSection({ fileId, rereadable, path }: { fileId: number; rereadable: boolean; path?: string }) {
  const t = useTranslations("files.details");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError, error } = useFileText(fileId, open, path);
  const readAgain = useReadAgainAction();
  const bodyId = `file-text-${fileId}`;

  const copy = async () => {
    if (!data?.text) return;
    if (await copyText(data.text)) toast.success(t("textCopied"));
    else toast.error(t("textCopyFailed"));
  };

  return (
    <section data-testid="file-text">
      <div className="mb-1 flex items-center justify-between gap-2">
        <button
          type="button"
          className="-ml-1 inline-flex items-center gap-1 rounded px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((o) => !o)}
          data-testid="file-text-toggle"
        >
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
          {t("text")}
        </button>
        <div className="flex items-center gap-1">
          {open && data?.state === "ready" && (
            <Button variant="ghost" size="xs" onClick={() => void copy()} data-testid="file-text-copy">
              <Copy className="size-3.5" />
              {tc("copy")}
            </Button>
          )}
          {rereadable && (
            <Button
              variant="outline"
              size="xs"
              title={t("readAgainHint")}
              disabled={readAgain.pending}
              onClick={() => readAgain.run([fileId])}
              data-testid="file-read-again"
            >
              <ScanSearch className="size-3.5" />
              {t("readAgain")}
            </Button>
          )}
        </div>
      </div>
      {open && (
        <div id={bodyId} className="space-y-1.5">
          {isError ? (
            <p className="text-xs text-muted-foreground">{errorMessage(error)}</p>
          ) : isLoading || !data ? (
            <p className="text-xs text-muted-foreground">{tc("loading")}</p>
          ) : data.state === "pending" ? (
            <p className="text-xs text-muted-foreground" data-testid="file-text-pending">
              {t("textPending")}
            </p>
          ) : data.state === "none" || !data.text ? (
            <p className="text-xs text-muted-foreground" data-testid="file-text-none">
              {t("textNone")}
            </p>
          ) : (
            <>
              {data.version_created_at !== null && (
                <p className="text-xs text-muted-foreground">{t("textFrom", { date: formatDateTime(data.version_created_at * 1000) })}</p>
              )}
              {data.reading_again && (
                <p className="text-xs text-muted-foreground" role="status">
                  {t("textReadingAgain")}
                </p>
              )}
              <pre
                className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-muted/40 p-2 font-sans text-xs"
                tabIndex={0}
                aria-label={t("text")}
                data-testid="file-text-body"
              >
                {data.text}
              </pre>
              {data.truncated && (
                <p className="text-xs text-muted-foreground" data-testid="file-text-cut">
                  {t("textCut", { shown: fileSize(new TextEncoder().encode(data.text).length), total: fileSize(data.total_bytes) })}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
