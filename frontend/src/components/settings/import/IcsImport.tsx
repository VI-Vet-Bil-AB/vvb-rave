"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarChoice, calendarChoiceBody } from "@/components/calendar/CalendarChoice";
import { apiPostBytes } from "@/lib/api";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { formatFileSize } from "@/lib/i18n/format";
import { FilePickButton } from "./FilePickButton";

/** The server's limit for one .ics file (backend calendar/ics.rs `MAX_ICS_BYTES`). */
export const MAX_ICS_BYTES = 2 * 1024 * 1024;

interface IcsImportResult {
  created: number;
  skipped: number;
}

/**
 * Events from an .ics file (an export of another calendar) into one of
 * your calendars: `POST /api/calendar/events/import-ics`. Events already
 * here (by their UID) are skipped, so importing the same file twice is safe.
 */
export function IcsImport() {
  const t = useTranslations("importExport.ics");
  const qc = useQueryClient();
  const [calendar, setCalendar] = useState("");
  const run = useMutation({
    mutationFn: (file: File) => {
      if (file.size > MAX_ICS_BYTES) throw new Error(t("tooLarge", { max: formatFileSize(MAX_ICS_BYTES) }));
      const id = calendarChoiceBody(calendar).calendar;
      return apiPostBytes<IcsImportResult>(`/calendar/events/import-ics${id ? `?calendar=${id}` : ""}`, file, "text/calendar");
    },
    onSuccess: () => void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("calendar") }),
  });
  return (
    <div className="space-y-2" data-testid="ics-import">
      <p className="text-xs text-muted-foreground">{t("hint", { max: formatFileSize(MAX_ICS_BYTES) })}</p>
      <div className="flex flex-wrap items-center gap-2">
        <CalendarChoice value={calendar} onChange={setCalendar} className="py-1.5 text-sm" testId="ics-import-calendar" />
        <FilePickButton label={t("choose")} accept=".ics,.ical,.ifb,text/calendar" busy={run.isPending} onFile={(f) => run.mutate(f)} testId="import-ics" />
      </div>
      {run.isError && (
        <p role="alert" className="text-xs text-destructive">
          {t("failed", { error: errorMessage(run.error) })}
        </p>
      )}
      {run.isSuccess && (
        <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
          {t("done", { created: run.data.created, skipped: run.data.skipped })}
        </p>
      )}
    </div>
  );
}
