"use client";

import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FileTypeIcon, fileSize, useFileTypeLabel } from "@/components/files/parts";
import { docDateSeconds } from "@/components/files/FileTable";
import { useGuestDetails } from "@/hooks/useGuestShare";
import { formatDate, formatDateTime } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import type { GuestField } from "@/types/guestShare";

function Row({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-2 py-1 text-sm" data-testid={testId}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function FieldValue({ f }: { f: GuestField }) {
  const tv = useTranslations("guest.view");
  switch (f.kind) {
    case "boolean":
      return <>{f.value === "true" ? tv("yes") : tv("no")}</>;
    case "date":
      return <>{/^\d{4}-\d{2}-\d{2}$/.test(f.value) ? formatDate(docDateSeconds(f.value) * 1000) : f.value}</>;
    case "monetary":
      return <>{f.currency ? `${f.value} ${f.currency}` : f.value}</>;
    case "url":
      return /^https?:\/\//i.test(f.value) ? (
        <a href={f.value} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
          {f.value}
        </a>
      ) : (
        <>{f.value}</>
      );
    default:
      return <>{f.value}</>;
  }
}

/**
 * An item's details for a share's recipient: size, type, when it changed,
 * its versions, and the document fields when the share shows them (never
 * notes). Read only.
 */
export function GuestDetailsPanel({ share, file, fieldsShown, onClose }: { share: string; file: number | null; fieldsShown: boolean; onClose: () => void }) {
  const t = useTranslations("files.details");
  const td = useTranslations("files.document");
  const tv = useTranslations("guest.view");
  const tc = useTranslations("common");
  const typeLabel = useFileTypeLabel();
  const q = useGuestDetails(share, file);
  const d = q.data;
  const doc = d?.item.document;
  return (
    <aside className="hidden w-80 shrink-0 overflow-y-auto rounded-md border border-border p-3 md:block" aria-label={t("title")} data-testid="guest-details">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">{t("title")}</h3>
        <Button variant="ghost" size="icon-sm" aria-label={tc("close")} title={tc("close")} onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>
      {file === null ? (
        <p className="text-sm text-muted-foreground">{t("pick")}</p>
      ) : !d ? (
        <Loader2 className="mx-auto mt-4 size-5 animate-spin text-muted-foreground" />
      ) : (
        <>
          <div className="mb-2 flex items-center gap-2">
            <FileTypeIcon type={d.item.kind === "folder" ? "folder" : d.item.file_type} />
            <span className="min-w-0 break-words text-sm font-medium">{d.item.name}</span>
          </div>
          <dl>
            {d.item.kind === "file" && <Row label={t("size")}>{fileSize(d.item.size)}</Row>}
            <Row label={t("type")}>{typeLabel(d.item.kind === "folder" ? "folder" : d.item.file_type)}</Row>
            <Row label={t("modified")}>{formatDateTime(d.item.modified_at * 1000)}</Row>
            {d.item.kind === "file" && (
              <Row label={t("versions")} testId="guest-details-versions">
                {tv("versionCount", { count: d.versions })}
                {d.version_at !== null && <span className="block text-xs text-muted-foreground">{tv("currentVersion", { date: formatDateTime(d.version_at * 1000) })}</span>}
              </Row>
            )}
          </dl>
          {fieldsShown && d.fields_shown && d.item.kind === "file" && (doc || d.fields.length > 0) && (
            <section className="mt-3 border-t border-border pt-2" data-testid="guest-details-document">
              <h4 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{td("title")}</h4>
              <dl>
                {doc?.date && <Row label={td("date")}>{formatDate(docDateSeconds(doc.date) * 1000)}</Row>}
                {doc?.correspondent && <Row label={td("correspondent")}>{doc.correspondent}</Row>}
                {doc?.doc_type && <Row label={td("type")}>{doc.doc_type}</Row>}
                {doc?.asn != null && <Row label={td("asn")}>{doc.asn}</Row>}
                {d.fields.map((f) => (
                  <Row key={f.name} label={f.name}>
                    <FieldValue f={f} />
                  </Row>
                ))}
              </dl>
            </section>
          )}
        </>
      )}
    </aside>
  );
}
