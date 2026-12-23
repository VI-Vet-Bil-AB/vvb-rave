"use client";

import { useState } from "react";
import { Folder, Plus, Trash2 } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { DateTimeField } from "@/components/shared/DateTimeField";
import { FolderPickerDialog } from "@/components/files/FolderPickerDialog";
import { useDocLists, useSaveDocRule } from "@/hooks/useDocFields";
import { useFileDetail } from "@/hooks/useFiles";
import { useTags } from "@/hooks/useTags";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import type { DocRule, DocRuleAction, DocRuleCondition } from "@/types/docFields";

const FIELD = "rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50";

const CONDITIONS = ["text", "name", "regex", "sender", "folder"] as const;
const ACTIONS = ["type", "correspondent", "tag", "move", "field", "field_text", "payment"] as const;

function FolderButton({ id, onPick }: { id: number | null | undefined; onPick: (id: number | null) => void }) {
  const t = useTranslations("settings.files.docFields");
  const tf = useTranslations("files");
  const [open, setOpen] = useState(false);
  // 0 is the top of My files (a move action's), not a file to look up.
  const { data } = useFileDetail(id ? id : null);
  const label = id === undefined ? t("chooseFolder") : id === null || id === 0 ? tf("myFiles") : (data?.file.name ?? "…");
  return (
    <>
      <button type="button" className={`${FIELD} inline-flex min-w-32 items-center gap-1.5`} onClick={() => setOpen(true)} data-testid="doc-rule-folder">
        <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{label}</span>
      </button>
      {open && (
        <FolderPickerDialog
          title={t("chooseFolder")}
          confirmLabel={t("useFolder")}
          initial={id ?? null}
          onClose={() => setOpen(false)}
          onPick={(f) => {
            onPick(f);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function ConditionRow({ c, onChange, onRemove }: { c: DocRuleCondition; onChange: (c: DocRuleCondition) => void; onRemove: () => void }) {
  const t = useTranslations("settings.files.docFields");
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="doc-rule-condition">
      <select className={FIELD} aria-label={t("condition")} value={c.kind} onChange={(e) => onChange({ kind: e.target.value, value: "" })}>
        {CONDITIONS.map((k) => (
          <option key={k} value={k}>
            {t(`cond.${k}`)}
          </option>
        ))}
      </select>
      {c.kind === "folder" ? (
        <FolderButton id={c.folder_id} onPick={(f) => f !== null && onChange({ ...c, folder_id: f })} />
      ) : (
        <input
          className={`${FIELD} min-w-40 flex-1 ${c.kind === "regex" ? "font-mono text-xs" : ""}`}
          aria-label={t("value")}
          value={c.value}
          onChange={(e) => onChange({ ...c, value: e.target.value })}
        />
      )}
      <button type="button" className="text-muted-foreground hover:text-destructive" aria-label={t("removeCondition")} onClick={onRemove}>
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}

function ActionRow({ a, onChange, onRemove }: { a: DocRuleAction; onChange: (a: DocRuleAction) => void; onRemove: () => void }) {
  const t = useTranslations("settings.files.docFields");
  const { data: lists } = useDocLists();
  const { data: tags } = useTags();
  const field = a.kind === "field" ? lists?.fields.find((f) => f.id === a.id) : undefined;
  const pick = (
    options: { id: number | string; name: string }[],
    value: number | string | undefined,
    set: (v: string) => void,
  ) => (
    <select className={`${FIELD} min-w-40`} aria-label={t("value")} value={value ?? ""} onChange={(e) => set(e.target.value)}>
      <option value="">{t("choose")}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="doc-rule-action">
      <select className={FIELD} aria-label={t("action")} value={a.kind} onChange={(e) => onChange({ kind: e.target.value })}>
        {ACTIONS.map((k) => (
          <option key={k} value={k}>
            {t(`act.${k === "field_text" ? "fieldText" : k}`)}
          </option>
        ))}
      </select>
      {a.kind === "type" && pick(lists?.types ?? [], a.id, (v) => onChange({ ...a, id: v ? Number(v) : undefined }))}
      {a.kind === "correspondent" && pick(lists?.correspondents ?? [], a.id, (v) => onChange({ ...a, id: v ? Number(v) : undefined }))}
      {a.kind === "tag" && pick(tags?.tags ?? [], a.tag_id, (v) => onChange({ ...a, tag_id: v || undefined }))}
      {a.kind === "move" && <FolderButton id={a.id === undefined ? undefined : a.id} onPick={(f) => onChange({ ...a, id: f ?? 0 })} />}
      {a.kind === "field" && (
        <>
          {pick(lists?.fields ?? [], a.id, (v) => onChange({ ...a, id: v ? Number(v) : undefined, value: "" }))}
          {field?.kind === "select" || field?.kind === "boolean" ? (
            <select className={FIELD} aria-label={t("fieldValue")} value={a.value ?? ""} onChange={(e) => onChange({ ...a, value: e.target.value })}>
              <option value="">{t("choose")}</option>
              {(field.kind === "boolean" ? ["true", "false"] : field.options).map((o) => (
                <option key={o} value={o}>
                  {field.kind === "boolean" ? t(o === "true" ? "yes" : "no") : o}
                </option>
              ))}
            </select>
          ) : field?.kind === "date" ? (
            <DateTimeField dateOnly className={`${FIELD} min-w-32`} ariaLabel={t("fieldValue")} value={a.value ?? ""} onChange={(v) => onChange({ ...a, value: v })} />
          ) : (
            <input
              className={`${FIELD} min-w-32 flex-1`}
              aria-label={t("fieldValue")}
              value={a.value ?? ""}
              onChange={(e) => onChange({ ...a, value: e.target.value })}
            />
          )}
        </>
      )}
      {a.kind === "field_text" && (
        <>
          {pick(lists?.fields ?? [], a.id, (v) => onChange({ ...a, id: v ? Number(v) : undefined }))}
          <input
            className={`${FIELD} min-w-40 flex-1 font-mono text-xs`}
            aria-label={t("fieldRegex")}
            placeholder={t("fieldRegexPlaceholder")}
            value={a.value ?? ""}
            onChange={(e) => onChange({ ...a, value: e.target.value })}
            data-testid="doc-rule-field-regex"
          />
          <p className="basis-full text-xs text-muted-foreground">{t("fieldTextHint")}</p>
        </>
      )}
      {a.kind === "payment" && <p className="min-w-40 flex-1 text-xs text-muted-foreground">{t("paymentHint")}</p>}
      <button type="button" className="text-muted-foreground hover:text-destructive" aria-label={t("removeAction")} onClick={onRemove}>
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}

/**
 * A document rule: when a file is added and its text is read, the rule's
 * conditions (all or any) are checked and its actions done, as the mail
 * filters' editor looks.
 */
export function DocumentRuleDialog({ rule, onClose }: { rule: DocRule | null; onClose: () => void }) {
  const t = useTranslations("settings.files.docFields");
  const tc = useTranslations("common");
  const save = useSaveDocRule({ quiet: true });
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(rule?.name ?? "");
  const [matchAll, setMatchAll] = useState(rule?.match_all ?? true);
  const [stop, setStop] = useState(rule?.stop ?? false);
  const [conditions, setConditions] = useState<DocRuleCondition[]>(rule?.conditions ?? [{ kind: "text", value: "" }]);
  const [actions, setActions] = useState<DocRuleAction[]>(rule?.actions ?? [{ kind: "type" }]);
  const ready = name.trim() !== "" && conditions.length > 0 && actions.length > 0;
  const submit = () => {
    setError(null);
    save.mutate(
      { id: rule?.id, body: { name: name.trim(), enabled: rule?.enabled ?? true, match_all: matchAll, stop, conditions, actions } },
      { onSuccess: onClose, onError: (e) => setError(errorMessage(e)) },
    );
  };
  const at = <T,>(list: T[], i: number, v: T) => list.map((x, j) => (j === i ? v : x));

  return (
    <Dialog
      onClose={onClose}
      title={rule ? t("editRule") : t("newRule")}
      size="lg"
      mobile="full"
      dismissOnOutside={false}
      initialFocus={false}
      testId="doc-rule-dialog"
      bodyClassName="space-y-5"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-md px-4 py-2 text-sm text-muted-foreground hover:text-foreground">
            {tc("cancel")}
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!ready || save.isPending}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {t("saveRule")}
          </button>
        </>
      }
    >
      {rule?.missing && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm" role="status" data-testid="doc-rule-missing-note">
          {t("ruleMissingHint")}
        </p>
      )}
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="doc-rule-name">
          {tc("name")}
        </label>
        <input id="doc-rule-name" className={`${FIELD} w-full`} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium">
          {t("conditions")}
          <select className={`${FIELD} py-0.5 text-xs`} aria-label={t("matchMode")} value={matchAll ? "all" : "any"} onChange={(e) => setMatchAll(e.target.value === "all")}>
            <option value="all">{t("matchAll")}</option>
            <option value="any">{t("matchAny")}</option>
          </select>
        </legend>
        {conditions.map((c, i) => (
          <ConditionRow key={i} c={c} onChange={(v) => setConditions(at(conditions, i, v))} onRemove={() => setConditions(conditions.filter((_, j) => j !== i))} />
        ))}
        <button type="button" className="inline-flex items-center gap-1 text-sm text-primary hover:underline" onClick={() => setConditions([...conditions, { kind: "text", value: "" }])}>
          <Plus className="size-3.5" />
          {t("addCondition")}
        </button>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{t("actions")}</legend>
        {actions.map((a, i) => (
          <ActionRow key={i} a={a} onChange={(v) => setActions(at(actions, i, v))} onRemove={() => setActions(actions.filter((_, j) => j !== i))} />
        ))}
        <button type="button" className="inline-flex items-center gap-1 text-sm text-primary hover:underline" onClick={() => setActions([...actions, { kind: "type" }])}>
          <Plus className="size-3.5" />
          {t("addAction")}
        </button>
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-primary" checked={stop} onChange={(e) => setStop(e.target.checked)} />
        {t("stop")}
      </label>
      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert" data-testid="doc-rule-error">
          {error}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("rulesHint")}</p>
    </Dialog>
  );
}
