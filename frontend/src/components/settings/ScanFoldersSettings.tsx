"use client";

import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, ChevronUp, Folder, Loader2, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/input";
import { FolderPickerDialog } from "@/components/files/FolderPickerDialog";
import { useFileDetail, useUpdateFilesSettings } from "@/hooks/useFiles";
import { useCreateTag, useTags } from "@/hooks/useTags";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ScanFolder, ScanFolderInput } from "@/types/files";
import { SettingsCard, SettingsSection } from "./SettingsUi";

/** The server's limits (backend files/scan_folders.rs). */
export const MAX_SCAN_FOLDERS = 12;
export const MAX_SCAN_FOLDER_NAME = 40;

const SELECT_CLASS = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50";
const NEW_TAG = "__new__";

/** A list entry as sent back: what the server keeps. */
function toInput(f: ScanFolder): ScanFolderInput {
  return { id: f.id, name: f.name, folder_id: f.folder_id, tag_id: f.tag?.id ?? null };
}

type Editing = { index: number | null; entry: ScanFolder | null };

/**
 * Settings → Files → *Scan folders*: where a scan goes in one tap ("Private",
 * "Company"), a folder of My files and a tag if wanted. Chips in the Save the
 * scan dialog, and shortcuts on the Android app's icon. Each change saves
 * the whole list (the server checks it).
 */
export function ScanFoldersSettings({ list }: { list: ScanFolder[] | undefined }) {
  const t = useTranslations("settings.files.scanFolders");
  const tc = useTranslations("common");
  const tf = useTranslations("files");
  const update = useUpdateFilesSettings();
  const [editing, setEditing] = useState<Editing | null>(null);
  // Which opening of the dialog a save belongs to: a save that ends after
  // its dialog was closed (and maybe another opened) closes nothing.
  const opened = useRef(0);
  const edit = (e: Editing | null) => {
    opened.current += 1;
    setEditing(e);
  };
  const folders = list ?? [];
  const full = folders.length >= MAX_SCAN_FOLDERS;

  const save = (next: ScanFolderInput[], done?: () => void) =>
    update.mutate(
      { scan_folders: next },
      {
        onSuccess: () => done?.(),
        onError: (e) => toast.error(tc("errorWithReason", { message: tc("saveFailed"), reason: errorMessage(e) })),
      },
    );

  const move = (index: number, by: -1 | 1) => {
    const next = folders.map(toInput);
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    save(next);
  };

  return (
    <SettingsSection
      id="setting-scan-folders"
      title={t("title")}
      description={t("description")}
      card={false}
      actions={
        <Button size="sm" variant="outline" disabled={!list || full || update.isPending} onClick={() => edit({ index: null, entry: null })} title={full ? t("full", { max: MAX_SCAN_FOLDERS }) : undefined}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      }
    >
      {folders.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <SettingsCard>
          <ul aria-label={t("title")}>
            {folders.map((f, i) => (
              <li key={f.id} className="flex items-center gap-3 px-4 py-3" data-testid="scan-folder-row">
                <div className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => move(i, -1)}
                    disabled={i === 0 || update.isPending}
                    className="text-muted-foreground hover:text-foreground disabled:opacity-25"
                    aria-label={t("moveUp", { name: f.name })}
                  >
                    <ChevronUp className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(i, 1)}
                    disabled={i === folders.length - 1 || update.isPending}
                    className="text-muted-foreground hover:text-foreground disabled:opacity-25"
                    aria-label={t("moveDown", { name: f.name })}
                  >
                    <ChevronDown className="size-3.5" />
                  </button>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{f.name}</div>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    {f.broken ? (
                      <span className="inline-flex items-center gap-1 text-destructive">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden />
                        {t("folderGone")}
                      </span>
                    ) : (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <Folder className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">{f.folder_path ?? tf("myFiles")}</span>
                      </span>
                    )}
                    {f.tag && (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <Tag className="size-3 shrink-0" style={{ color: f.tag.color }} aria-hidden />
                        <span className="truncate">{f.tag.name}</span>
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => edit({ index: i, entry: f })}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label={t("edit", { name: f.name })}
                >
                  <Pencil className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => save(folders.filter((_, j) => j !== i).map(toInput))}
                  disabled={update.isPending}
                  className="text-muted-foreground hover:text-destructive"
                  aria-label={t("remove", { name: f.name })}
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        </SettingsCard>
      )}
      <p className="text-xs text-muted-foreground">{t("appHint")}</p>
      {editing && (
        <ScanFolderDialog
          entry={editing.entry}
          pending={update.isPending}
          onClose={() => edit(null)}
          onSave={(value) => {
            const next = folders.map(toInput);
            if (editing.index === null) next.push(value);
            else next[editing.index] = value;
            const at = opened.current;
            save(next, () => at === opened.current && edit(null));
          }}
        />
      )}
    </SettingsSection>
  );
}

/** Add or edit one scan folder: its name, folder and tag. */
function ScanFolderDialog({
  entry,
  pending,
  onClose,
  onSave,
}: {
  entry: ScanFolder | null;
  pending: boolean;
  onClose: () => void;
  onSave: (value: ScanFolderInput) => void;
}) {
  const t = useTranslations("settings.files.scanFolders");
  const tc = useTranslations("common");
  const tf = useTranslations("files");
  const te = useTranslations("errors");
  const [name, setName] = useState(entry?.name ?? "");
  const [nameMissing, setNameMissing] = useState(false);
  // A folder picked while the name is empty names the entry after it (made
  // in the picker as "Scans", say), until the user types one of their own.
  const [nameFromFolder, setNameFromFolder] = useState(false);
  const [folder, setFolder] = useState<number | null>(entry?.folder_id ?? null);
  const [picked, setPicked] = useState(false);
  const [tagId, setTagId] = useState<string>(entry?.tag?.id ?? "");
  const [picking, setPicking] = useState(false);
  const [newTag, setNewTag] = useState<string | null>(null);
  const { data: tagData } = useTags();
  const createTag = useCreateTag();
  // A folder picked here: its name from Files (the entry's own path until then).
  const detail = useFileDetail(picked ? folder : null);
  const folderLabel =
    folder === null ? tf("myFiles")
    : !picked ? (entry?.broken ? t("folderGone") : (entry?.folder_path ?? "…"))
    : detail.data ? [...detail.data.path.map((c) => c.name), detail.data.file.name].join("/")
    : "…";
  if (nameFromFolder && detail.data && detail.data.file.id === folder) {
    setNameFromFolder(false);
    if (!name.trim()) {
      setName(detail.data.file.name.slice(0, MAX_SCAN_FOLDER_NAME));
      setNameMissing(false);
    }
  }
  const broken = !picked && !!entry?.broken;
  const tags = tagData?.tags ?? [];

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const n = name.trim();
    if (!n) {
      // Said, not a Save button that does nothing.
      setNameMissing(true);
      document.getElementById("scan-folder-name")?.focus();
      return;
    }
    onSave({ ...(entry ? { id: entry.id } : {}), name: n, folder_id: folder, tag_id: tagId || null });
  };

  const addTag = () => {
    const n = (newTag ?? "").trim();
    if (!n) return;
    createTag.mutate(
      { name: n },
      {
        onSuccess: (tag) => {
          setTagId(tag.id);
          setNewTag(null);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <>
      <Dialog
        title={entry ? t("editTitle") : t("addTitle")}
        onClose={onClose}
        size="sm"
        testId="scan-folder-dialog"
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button onClick={() => submit()} disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" />}
              {tc("save")}
            </Button>
          </>
        }
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="scan-folder-name" className="text-sm font-medium">
              {t("name")}
            </label>
            <Input
              id="scan-folder-name"
              className="mt-1.5"
              value={name}
              maxLength={MAX_SCAN_FOLDER_NAME}
              placeholder={t("namePlaceholder")}
              aria-invalid={nameMissing || undefined}
              aria-describedby={nameMissing ? "scan-folder-name-missing" : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setNameMissing(false);
                setNameFromFolder(false);
              }}
            />
            {nameMissing && (
              <p id="scan-folder-name-missing" role="alert" className="mt-1 text-xs text-destructive">
                {te("server.nameRequired")}
              </p>
            )}
          </div>
          <div>
            <span id="scan-folder-folder" className="text-sm font-medium">
              {t("folder")}
            </span>
            <button
              type="button"
              onClick={() => setPicking(true)}
              aria-labelledby="scan-folder-folder scan-folder-folder-value"
              data-testid="scan-folder-folder"
              className={cn(SELECT_CLASS, "mt-1.5 flex items-center gap-1.5 text-left hover:bg-accent", broken && "text-destructive")}
            >
              {broken ? <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> : <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
              <span id="scan-folder-folder-value" className="truncate">
                {folderLabel}
              </span>
            </button>
          </div>
          <div>
            <label htmlFor="scan-folder-tag" className="text-sm font-medium">
              {t("tag")}
            </label>
            {newTag === null ? (
              <select
                id="scan-folder-tag"
                className={cn(SELECT_CLASS, "mt-1.5")}
                value={tagId}
                onChange={(e) => (e.target.value === NEW_TAG ? setNewTag("") : setTagId(e.target.value))}
              >
                <option value="">{t("noTag")}</option>
                {tags.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.name}
                  </option>
                ))}
                <option value={NEW_TAG}>{t("newTag")}</option>
              </select>
            ) : (
              <div className="mt-1.5 flex gap-2">
                <Input
                  id="scan-folder-tag"
                  autoFocus
                  value={newTag}
                  maxLength={100}
                  placeholder={t("newTagName")}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                />
                <Button type="button" size="sm" onClick={addTag} disabled={!newTag.trim() || createTag.isPending}>
                  {t("createTag")}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setNewTag(null)}>
                  {tc("cancel")}
                </Button>
              </div>
            )}
            <p className="mt-1 text-xs text-muted-foreground">{t("tagHint")}</p>
          </div>
        </form>
      </Dialog>
      {picking && (
        <FolderPickerDialog
          title={t("chooseFolder")}
          confirmLabel={t("useFolder")}
          initial={broken ? null : folder}
          testId="scan-folder-picker"
          onClose={() => setPicking(false)}
          onPick={(f) => {
            setPicking(false);
            setFolder(f);
            setPicked(true);
            setNameFromFolder(f !== null && !name.trim());
          }}
        />
      )}
    </>
  );
}
