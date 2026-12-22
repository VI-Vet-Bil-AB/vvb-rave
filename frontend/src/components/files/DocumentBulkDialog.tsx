"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/shared/DateTimeField";
import { useBulkDocument, useDocLists } from "@/hooks/useDocFields";
import { useTranslations } from "@/lib/i18n";
import type { DocChange } from "@/types/docFields";

const FIELD = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50";

/** "keep": not changed; "clear": taken off; else the type's id. */
type TypeChoice = "keep" | "clear" | string;

/**
 * A document type, correspondent or date on the selected files at once
 * (folders in the selection are left out). What is left as "Keep" stays
 * as each file has it.
 */
export function DocumentBulkDialog({ ids, onClose }: { ids: number[]; onClose: () => void }) {
  const t = useTranslations("files.document");
  const tc = useTranslations("common");
  const { data: lists } = useDocLists();
  const bulk = useBulkDocument();
  const [type, setType] = useState<TypeChoice>("keep");
  const [correspondent, setCorrespondent] = useState("");
  const [clearCorrespondent, setClearCorrespondent] = useState(false);
  const [date, setDate] = useState("");

  const change: DocChange = {};
  if (type === "clear") change.type_id = null;
  else if (type !== "keep") change.type_id = Number(type);
  if (clearCorrespondent) change.correspondent = null;
  else if (correspondent.trim()) change.correspondent = correspondent.trim();
  if (date) change.date = date;
  const nothing = Object.keys(change).length === 0;

  const apply = () =>
    bulk.mutate(
      { ids, ...change },
      {
        onSuccess: (r) => {
          toast.success(t("bulkDone", { count: r.updated }));
          onClose();
        },
      },
    );

  return (
    <Dialog
      onClose={onClose}
      title={t("bulkTitle", { count: ids.length })}
      size="sm"
      testId="doc-bulk-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button disabled={nothing || bulk.isPending} onClick={apply}>
            {t("apply")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t("type")}</span>
          <select className={FIELD} value={type} onChange={(e) => setType(e.target.value)} aria-label={t("type")}>
            <option value="keep">{t("keep")}</option>
            <option value="clear">{t("clear")}</option>
            {(lists?.types ?? []).map((x) => (
              <option key={x.id} value={String(x.id)}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <div className="text-sm">
          <label className="mb-1 block font-medium" htmlFor="doc-bulk-correspondent">
            {t("correspondent")}
          </label>
          <input
            id="doc-bulk-correspondent"
            list="doc-bulk-correspondents"
            className={FIELD}
            value={correspondent}
            disabled={clearCorrespondent}
            placeholder={t("keep")}
            autoComplete="off"
            onChange={(e) => setCorrespondent(e.target.value)}
          />
          <datalist id="doc-bulk-correspondents">
            {(lists?.correspondents ?? []).map((c) => (
              <option key={c.id} value={c.name} />
            ))}
          </datalist>
          <label className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" className="accent-primary" checked={clearCorrespondent} onChange={(e) => setClearCorrespondent(e.target.checked)} />
            {t("clear")}
          </label>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t("date")}</span>
          <DateTimeField dateOnly className={FIELD} value={date} onChange={setDate} ariaLabel={t("date")} />
        </label>
      </div>
    </Dialog>
  );
}
