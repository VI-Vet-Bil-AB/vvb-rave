"use client";

import { useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Hash, ListFilter, Plus, Receipt, ScanText, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/shared/DateTimeField";
import {
  fetchNextAsn,
  useAddDocNote,
  useDeleteDocNote,
  useDocLists,
  useFileDocument,
  usePatchDocument,
  useReadDocumentDate,
  useReadPaymentDetails,
} from "@/hooks/useDocFields";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { formatDate, formatDateTime } from "@/lib/i18n/format";
import { useLocale, useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { DocChange, DocFieldDef, DocFieldValue, FileDocument } from "@/types/docFields";
import { searchTerm } from "./filterQuery";
import { docDateSeconds } from "./FileTable";

/**
 * Whether a date field's value is one to save: none, or a whole date. While
 * the year is typed a browser's date field passes 0002-…, 0020-…, 0202-…,
 * each of which would be saved (and could land after the real one).
 */
export function savableDate(v: string): boolean {
  return v === "" || /^[1-9]\d{3}-\d{2}-\d{2}$/.test(v);
}

export const FIELD = "w-full min-w-0 rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50";

/**
 * A text field that saves when it is left or Enter is pressed (Escape
 * puts the saved value back): `value` is what the server has.
 */
function CommitInput({
  value,
  onCommit,
  className,
  ...rest
}: { value: string; onCommit: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  // The server's value changed (saved here, or elsewhere): show it.
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  const commit = () => {
    if (draft.trim() !== value.trim()) onCommit(draft.trim());
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      setDraft(value);
    }
  };
  return <input {...rest} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={key} className={cn(FIELD, className)} />;
}

function FieldEditor({ def, value, onSet }: { def: DocFieldDef; value: DocFieldValue | undefined; onSet: (v: string | null, currency?: string) => void }) {
  const t = useTranslations("files.document");
  const v = value?.value ?? "";
  const label = def.name;
  switch (def.kind) {
    case "boolean":
      return (
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={label}
          checked={v === "true"}
          onChange={(e) => onSet(e.target.checked ? "true" : "false")}
        />
      );
    case "select":
      return (
        <select aria-label={label} className={FIELD} value={v} onChange={(e) => onSet(e.target.value || null)}>
          <option value="">{t("none")}</option>
          {def.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    case "date":
      return <DateTimeField dateOnly ariaLabel={label} className={FIELD} value={v} onChange={(x) => savableDate(x) && onSet(x || null)} />;
    case "monetary": {
      const currency = value?.currency || def.currency;
      return (
        <div className="flex min-w-0 items-center gap-1.5">
          <CommitInput aria-label={label} inputMode="decimal" value={v} onCommit={(x) => onSet(x || null)} />
          {currency && <span className="shrink-0 text-xs text-muted-foreground">{currency}</span>}
        </div>
      );
    }
    case "number":
      return <CommitInput aria-label={label} inputMode="decimal" value={v} onCommit={(x) => onSet(x || null)} />;
    default:
      return <CommitInput aria-label={label} type={def.kind === "url" ? "url" : "text"} value={v} onCommit={(x) => onSet(x || null)} />;
  }
}

function Notes({ doc }: { doc: FileDocument }) {
  const t = useTranslations("files.document");
  const add = useAddDocNote();
  const del = useDeleteDocNote();
  const [body, setBody] = useState("");
  const save = () => {
    if (!body.trim()) return;
    add.mutate({ id: doc.file_id, body }, { onSuccess: () => setBody("") });
  };
  return (
    <div className="space-y-2" data-testid="doc-notes">
      <div className="text-xs text-muted-foreground">{t("notes")}</div>
      {doc.notes.length > 0 && (
        <ul className="space-y-1.5">
          {doc.notes.map((n) => (
            <li key={n.id} className="group flex items-start gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-sm" data-testid="doc-note">
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-wrap break-words">{n.body}</p>
                <p className="text-xs text-muted-foreground">
                  {t("noteBy", { author: n.author.startsWith("mcp:") ? t("agent") : n.author, date: formatDateTime(n.created_at * 1000) })}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label={t("deleteNote")} title={t("deleteNote")} onClick={() => del.mutate({ id: doc.file_id, note: n.id })}>
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
        rows={2}
        placeholder={t("notePlaceholder")}
        aria-label={t("addNote")}
        className={cn(FIELD, "resize-y")}
      />
      <div className="flex justify-end">
        <Button variant="outline" size="xs" disabled={!body.trim() || add.isPending} onClick={save}>
          {t("addNote")}
        </Button>
      </div>
    </div>
  );
}

/** Searches Files for the value beside it (as Paperless' filter buttons). */
function FilterButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onClick} data-testid="doc-filter">
      <ListFilter className="size-4" />
    </Button>
  );
}

/**
 * The file's document fields in its details: the document date (read from
 * its text, or set), correspondent (a name, suggested from those used),
 * document type, ASN with the next free number, custom fields and notes.
 * Each saves on its own as it is changed. With `onFilter`, the
 * correspondent and the type have a button that searches Files for them.
 */
export function DocumentSection({ fileId, onFilter }: { fileId: number; onFilter?: (query: string) => void }) {
  const t = useTranslations("files.document");
  const { data: doc } = useFileDocument(fileId);
  const { data: lists } = useDocLists();
  const patch = usePatchDocument();
  const readDate = useReadDocumentDate();
  const readPayment = useReadPaymentDetails();
  const locale = useLocale();
  const [adding, setAdding] = useState<number[]>([]);
  if (!doc || !lists) return null;

  const set = (change: DocChange) => patch.mutate({ id: fileId, change });
  const shownFields = lists.fields.filter((f) => doc.fields.some((v) => v.field_id === f.id) || adding.includes(f.id));
  const addable = lists.fields.filter((f) => !shownFields.includes(f));
  const listId = `doc-correspondents-${fileId}`;

  return (
    <section data-testid="file-document">
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("title")}</h3>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-sm">
        <label className="text-muted-foreground" htmlFor={`doc-date-${fileId}`}>
          {t("date")}
        </label>
        <div className="flex min-w-0 items-center gap-1">
          <DateTimeField id={`doc-date-${fileId}`} dateOnly className={FIELD} value={doc.date ?? ""} onChange={(v) => savableDate(v) && set({ date: v || null })} />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("readDate")}
            title={t("readDate")}
            disabled={readDate.isPending}
            onClick={() =>
              readDate.mutate(fileId, {
                onError: (e) => toast.error(e instanceof ApiRequestError && e.code === "DOC_NO_DATE" ? t("noDateFound") : errorMessage(e)),
              })
            }
          >
            <ScanText className="size-4" />
          </Button>
        </div>
        {(doc.date === null || doc.date_auto) && (
          <p className="col-start-2 -mt-1 text-xs text-muted-foreground" data-testid="doc-date-hint">
            {doc.date === null ? t("dateHint") : t("dateAuto")}
          </p>
        )}

        <label className="text-muted-foreground" htmlFor={`doc-corr-${fileId}`}>
          {t("correspondent")}
        </label>
        <div className="flex min-w-0 items-center gap-1">
          <CommitInput id={`doc-corr-${fileId}`} list={listId} value={doc.correspondent ?? ""} onCommit={(v) => set({ correspondent: v || null })} autoComplete="off" />
          <datalist id={listId}>
            {lists.correspondents.map((c) => (
              <option key={c.id} value={c.name} />
            ))}
          </datalist>
          {onFilter && doc.correspondent && <FilterButton label={t("filterCorrespondent", { name: doc.correspondent })} onClick={() => onFilter(searchTerm("correspondent", doc.correspondent!))} />}
        </div>

        <label className="text-muted-foreground" htmlFor={`doc-type-${fileId}`}>
          {t("type")}
        </label>
        <div className="flex min-w-0 items-center gap-1">
          <select
            id={`doc-type-${fileId}`}
            className={FIELD}
            value={doc.type_id ?? ""}
            onChange={(e) => set({ type_id: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">{t("none")}</option>
            {lists.types.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          {onFilter && doc.doc_type && <FilterButton label={t("filterType", { name: doc.doc_type })} onClick={() => onFilter(searchTerm("doctype", doc.doc_type!))} />}
        </div>

        <label className="text-muted-foreground" htmlFor={`doc-asn-${fileId}`} title={t("asnHint")}>
          {t("asn")}
        </label>
        <div className="flex min-w-0 items-center gap-1">
          <CommitInput
            id={`doc-asn-${fileId}`}
            inputMode="numeric"
            value={doc.asn === null ? "" : String(doc.asn)}
            onCommit={(v) => {
              // Not a whole number would go as null (NaN in JSON) and clear the ASN.
              const asn = v ? Number(v) : null;
              if (asn !== null && !(Number.isSafeInteger(asn) && asn >= 1)) toast.error(t("asnInvalid"));
              else set({ asn });
            }}
          />
          {doc.asn === null && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("nextAsn")}
              title={t("nextAsn")}
              onClick={() => void fetchNextAsn().then((asn) => set({ asn }), (e) => toast.error(errorMessage(e)))}
            >
              <Hash className="size-4" />
            </Button>
          )}
        </div>

        {shownFields.map((def) => (
          <div key={def.id} className="contents" data-testid="doc-field">
            <span className="flex min-w-0 items-center gap-1 text-muted-foreground" title={def.name}>
              <span className="truncate">{def.name}</span>
              {doc.payment_auto.includes(def.id) && (
                <span role="img" className="shrink-0" title={t("readFromFile")} aria-label={t("readFromFile")} data-testid="doc-field-auto">
                  <ScanText className="size-3 opacity-70" aria-hidden />
                </span>
              )}
            </span>
            <div className="flex min-w-0 items-center gap-1">
              <FieldEditor
                def={def}
                value={doc.fields.find((v) => v.field_id === def.id)}
                onSet={(value, currency) => set({ fields: [{ field_id: def.id, value, currency }] })}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("removeField", { name: def.name })}
                title={t("removeField", { name: def.name })}
                onClick={() => {
                  setAdding((a) => a.filter((x) => x !== def.id));
                  if (doc.fields.some((v) => v.field_id === def.id)) set({ fields: [{ field_id: def.id, value: null }] });
                }}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      {addable.length > 0 && (
        <label className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Plus className="size-3" aria-hidden />
          <select
            aria-label={t("addField")}
            className="rounded border border-dashed border-muted-foreground/30 bg-transparent px-1 py-0.5 text-xs"
            value=""
            onChange={(e) => e.target.value && setAdding((a) => [...a, Number(e.target.value)])}
          >
            <option value="">{t("addField")}</option>
            {addable.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
          title={t("readPaymentHint")}
          disabled={readPayment.isPending}
          data-testid="doc-read-payment"
          onClick={() =>
            readPayment.mutate(
              { id: fileId, lang: locale },
              {
                onSuccess: () => toast.success(t("paymentRead")),
                onError: (e) => toast.error(e instanceof ApiRequestError && e.code === "DOC_NO_PAYMENT" ? t("noPaymentFound") : errorMessage(e)),
              },
            )
          }
        >
          <Receipt className="size-3" aria-hidden />
          {t("readPayment")}
        </button>
      </div>
      <div className="mt-3">
        <Notes doc={doc} />
      </div>
    </section>
  );
}

/** A document field's value, read only. */
export interface ShownField {
  name: string;
  /** As `DocFieldValue.kind`. */
  kind: string;
  value: string;
  currency: string;
}

function ShownValue({ f }: { f: ShownField }) {
  const tc = useTranslations("common");
  switch (f.kind) {
    case "boolean":
      return <>{f.value === "true" ? tc("yes") : tc("no")}</>;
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
 * The document fields read only, laid out as [`DocumentSection`]: for a
 * share's recipient (never notes). Nothing when the file has none.
 */
export function DocumentFieldsView({
  doc,
  fields,
}: {
  doc: { date?: string | null; correspondent?: string | null; doc_type?: string | null; asn?: number | null } | null | undefined;
  fields: ShownField[];
}) {
  const t = useTranslations("files.document");
  const rows: { label: string; value: ReactNode }[] = [];
  if (doc?.date) rows.push({ label: t("date"), value: formatDate(docDateSeconds(doc.date) * 1000) });
  if (doc?.correspondent) rows.push({ label: t("correspondent"), value: doc.correspondent });
  if (doc?.doc_type) rows.push({ label: t("type"), value: doc.doc_type });
  if (doc?.asn != null) rows.push({ label: t("asn"), value: doc.asn });
  for (const f of fields) rows.push({ label: f.name, value: <ShownValue f={f} /> });
  if (rows.length === 0) return null;
  return (
    <section data-testid="file-document-view">
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("title")}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
        {rows.map((r, i) => (
          <div key={i} className="contents">
            <dt className="truncate text-muted-foreground" title={r.label}>
              {r.label}
            </dt>
            <dd className="min-w-0 break-words">{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
