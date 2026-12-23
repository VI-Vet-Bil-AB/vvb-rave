"use client";

import { useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/AlertDialog";
import {
  useAddDocField,
  useAddNamed,
  useDeleteDocField,
  useDeleteDocRule,
  useDeleteNamed,
  useDocLists,
  useDocRules,
  useRenameNamed,
  useReorderDocRules,
  useSaveDocRule,
  useUpdateDocField,
  type DocNamedList,
} from "@/hooks/useDocFields";
import { useDisplayPreferences, useUpdateDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useTags } from "@/hooks/useTags";
import { useTranslations } from "@/lib/i18n";
import { DOC_FIELD_KINDS, type DocFieldDef, type DocFieldKind, type DocRule } from "@/types/docFields";
import { DocumentRuleDialog } from "./DocumentRuleDialog";
import { SettingsRow, SettingsSection } from "./SettingsUi";

const FIELD = "min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50";

/** A name typed in place (rename), saved on Enter or when left. */
function InlineName({ initial, label, onSave, onCancel }: { initial: string; label: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  const done = () => (v.trim() && v.trim() !== initial ? onSave(v.trim()) : onCancel());
  return (
    <input
      autoFocus
      aria-label={label}
      className={`${FIELD} flex-1`}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter") done();
        if (e.key === "Escape") onCancel();
      }}
    />
  );
}

function NamedList({ list, title, items }: { list: DocNamedList; title: string; items: { id: number; name: string; count: number }[] }) {
  const t = useTranslations("settings.files.docFields");
  const tc = useTranslations("common");
  const add = useAddNamed();
  const rename = useRenameNamed();
  const del = useDeleteNamed();
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const save = () => name.trim() && add.mutate({ list, name: name.trim() }, { onSuccess: () => setName("") });
  return (
    <SettingsSection title={title} id={`setting-doc-${list}`}>
      <div className="space-y-1 p-3" data-testid={`doc-list-${list}`}>
        {items.length === 0 && <p className="text-sm text-muted-foreground">{t(list === "types" ? "noTypes" : "noCorrespondents")}</p>}
        {items.map((x) => (
          <div key={x.id} className="flex items-center gap-2 text-sm" data-testid="doc-list-item">
            {editing === x.id ? (
              <InlineName
                initial={x.name}
                label={t("rename")}
                onCancel={() => setEditing(null)}
                onSave={(n) => rename.mutate({ list, id: x.id, name: n }, { onSettled: () => setEditing(null) })}
              />
            ) : (
              <span className="min-w-0 flex-1 truncate">{x.name}</span>
            )}
            <span className="shrink-0 text-xs text-muted-foreground">{t("count", { count: x.count })}</span>
            <Button variant="ghost" size="icon-sm" aria-label={t("renameItem", { name: x.name })} onClick={() => setEditing(x.id)}>
              <Pencil className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("deleteItem", { name: x.name })}
              onClick={async () => {
                if (x.count === 0 || (await confirm({ message: t("confirmDelete", { name: x.name, count: x.count }), destructive: true, confirmLabel: tc("delete") }))) del.mutate({ list, id: x.id });
              }}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ))}
        <div className="flex items-center gap-2 pt-2">
          <input
            className={`${FIELD} flex-1`}
            value={name}
            aria-label={t(list === "types" ? "newType" : "newCorrespondent")}
            placeholder={t(list === "types" ? "newType" : "newCorrespondent")}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <Button variant="outline" size="sm" disabled={!name.trim() || add.isPending} onClick={save}>
            <Plus className="size-4" />
            {t("add")}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}

function optionsOf(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function FieldRow({ def }: { def: DocFieldDef }) {
  const t = useTranslations("settings.files.docFields");
  const tc = useTranslations("common");
  const update = useUpdateDocField();
  const del = useDeleteDocField();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [options, setOptions] = useState(def.options.join("\n"));
  return (
    <div className="space-y-1 text-sm" data-testid="doc-field-def">
      <div className="flex items-center gap-2">
        {editing ? (
          <InlineName initial={def.name} label={t("rename")} onCancel={() => setEditing(false)} onSave={(name) => update.mutate({ id: def.id, patch: { name } }, { onSettled: () => setEditing(false) })} />
        ) : (
          <span className="min-w-0 flex-1 truncate">{def.name}</span>
        )}
        <span className="shrink-0 text-xs text-muted-foreground">
          {t(`kinds.${def.kind as DocFieldKind}`)}
          {def.currency ? ` · ${def.currency}` : ""}
        </span>
        <Button variant="ghost" size="icon-sm" aria-label={t("renameItem", { name: def.name })} onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("deleteItem", { name: def.name })}
          onClick={async () => {
            if (def.count === 0 || (await confirm({ message: t("confirmDeleteField", { name: def.name, count: def.count }), destructive: true, confirmLabel: tc("delete") }))) del.mutate(def.id);
          }}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      {def.kind === "select" && (
        <textarea
          aria-label={t("optionsOf", { name: def.name })}
          className={`${FIELD} w-full text-xs`}
          rows={Math.min(6, Math.max(2, def.options.length))}
          value={options}
          onChange={(e) => setOptions(e.target.value)}
          onBlur={() => optionsOf(options).join("\n") !== def.options.join("\n") && update.mutate({ id: def.id, patch: { options: optionsOf(options) } })}
        />
      )}
    </div>
  );
}

function Fields({ fields }: { fields: DocFieldDef[] }) {
  const t = useTranslations("settings.files.docFields");
  const add = useAddDocField();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DocFieldKind>("string");
  const [options, setOptions] = useState("");
  const [currency, setCurrency] = useState("");
  const canAdd = name.trim() && (kind !== "select" || optionsOf(options).length > 0);
  const save = () =>
    canAdd &&
    add.mutate(
      { name: name.trim(), kind, options: kind === "select" ? optionsOf(options) : [], currency: kind === "monetary" ? currency.trim() : "" },
      { onSuccess: () => (setName(""), setOptions(""), setCurrency("")) },
    );
  return (
    <SettingsSection title={t("fields")} description={t("fieldsHint")} id="setting-doc-fields">
      <div className="space-y-2 p-3" data-testid="doc-fields">
        {fields.length === 0 && <p className="text-sm text-muted-foreground">{t("noFields")}</p>}
        {fields.map((f) => (
          <FieldRow key={f.id} def={f} />
        ))}
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <input className={`${FIELD} flex-1`} value={name} aria-label={t("newField")} placeholder={t("newField")} onChange={(e) => setName(e.target.value)} />
          <select className={FIELD} value={kind} aria-label={t("kind")} onChange={(e) => setKind(e.target.value as DocFieldKind)}>
            {DOC_FIELD_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
          {kind === "monetary" && (
            <input className={`${FIELD} w-20`} value={currency} maxLength={3} aria-label={t("currency")} placeholder={t("currency")} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          )}
          <Button variant="outline" size="sm" disabled={!canAdd || add.isPending} onClick={save}>
            <Plus className="size-4" />
            {t("add")}
          </Button>
          {kind === "select" && (
            <textarea
              className={`${FIELD} basis-full text-xs`}
              rows={3}
              value={options}
              aria-label={t("options")}
              placeholder={t("options")}
              onChange={(e) => setOptions(e.target.value)}
            />
          )}
        </div>
      </div>
    </SettingsSection>
  );
}

function Rules({ rules }: { rules: DocRule[] }) {
  const t = useTranslations("settings.files.docFields");
  const tc = useTranslations("common");
  const del = useDeleteDocRule();
  const save = useSaveDocRule();
  const reorder = useReorderDocRules();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<DocRule | "new" | null>(null);
  const move = (i: number, by: number) => {
    const ids = rules.map((r) => r.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    reorder.mutate(ids);
  };
  return (
    <SettingsSection
      title={t("rules")}
      description={t("rulesHint")}
      id="setting-doc-rules"
      actions={
        <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
          <Plus className="size-4" />
          {t("newRule")}
        </Button>
      }
    >
      <div className="space-y-1 p-3" data-testid="doc-rules">
        {rules.length === 0 && <p className="text-sm text-muted-foreground">{t("noRules")}</p>}
        {rules.map((r, i) => (
          <div key={r.id} className="flex items-center gap-2 text-sm" data-testid="doc-rule">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              aria-label={t("ruleOn", { name: r.name })}
              checked={r.enabled}
              onChange={(e) => {
                const { name, match_all, stop, conditions, actions } = r;
                save.mutate({ id: r.id, body: { name, enabled: e.target.checked, match_all, stop, conditions, actions } });
              }}
            />
            <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => setEditing(r)}>
              {r.name}
            </button>
            {r.missing && (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-amber-600 dark:text-amber-400" title={t("ruleMissingHint")} data-testid="doc-rule-missing">
                <AlertTriangle className="size-3.5" aria-hidden />
                {t("ruleMissing")}
              </span>
            )}
            <Button variant="ghost" size="icon-sm" aria-label={t("moveUp")} disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={t("moveDown")} disabled={i === rules.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("deleteItem", { name: r.name })}
              onClick={async () => (await confirm({ message: t("confirmDeleteRule", { name: r.name }), destructive: true, confirmLabel: tc("delete") })) && del.mutate(r.id)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ))}
      </div>
      {editing && <DocumentRuleDialog rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </SettingsSection>
  );
}

/**
 * The tag that marks files to go through: a file with it has *Done* in its
 * details, which takes the tag off and shows the next file. Per user, kept
 * with the display preferences (`files_review_tag`).
 */
function ReviewTag() {
  const t = useTranslations("settings.files.docFields");
  const { data: prefs } = useDisplayPreferences();
  const { data: tags } = useTags();
  const update = useUpdateDisplayPreferences();
  const value = prefs?.files_review_tag ?? "";
  const list = tags?.tags ?? [];
  // A tag deleted since: none.
  const shown = list.some((x) => x.id === value) ? value : "";
  return (
    <SettingsSection title={t("review")} id="setting-doc-review">
      <SettingsRow label={<label htmlFor="doc-review-tag">{t("reviewTag")}</label>} description={t("reviewTagHint")}>
        <select
          id="doc-review-tag"
          className={`${FIELD} min-w-40`}
          value={shown}
          disabled={!prefs}
          onChange={(e) => update.mutate({ files_review_tag: e.target.value })}
          data-testid="doc-review-tag"
        >
          <option value="">{t("reviewTagNone")}</option>
          {list.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * Settings → Files → Document fields: the document types, correspondents
 * and custom fields files are described with (as in Paperless), and the
 * rules that set them on new files.
 */
export function DocumentFieldsSettings() {
  const t = useTranslations("settings.files.docFields");
  const { data } = useDocLists();
  const { data: rules } = useDocRules();
  if (!data) return null;
  return (
    <div className="space-y-8" id="setting-document-fields" data-testid="document-fields-settings">
      <div>
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <NamedList list="types" title={t("types")} items={data.types} />
      <NamedList list="correspondents" title={t("correspondents")} items={data.correspondents} />
      <Fields fields={data.fields} />
      <Rules rules={rules?.rules ?? []} />
      <ReviewTag />
    </div>
  );
}
