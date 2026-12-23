"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useRenameFile } from "@/hooks/useFiles";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import type { FileEntry } from "@/types/files";
import { FIELD } from "./DocumentSection";

/**
 * A file name as its base and its extension (".pdf"): the extension is the
 * part after the last dot, when that is short and has no spaces; a folder,
 * a name without one or a dot file (".env") is all base.
 */
export function splitName(name: string, isFile: boolean): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (!isFile || dot <= 0 || !/^\.[^\s.]{1,10}$/.test(name.slice(dot))) return { base: name, ext: "" };
  return { base: name.slice(0, dot), ext: name.slice(dot) };
}

/** The name the field gives: the base typed, the extension kept (not added twice when typed too). */
export function joinName(typed: string, ext: string): string {
  const base = typed.trim();
  if (!ext || base.toLowerCase().endsWith(ext.toLowerCase())) return base;
  return base + ext;
}

/**
 * The item's name as a field of its details, like the document fields: the
 * base name in the field, a file's extension after it (kept). Saved when
 * left or on Enter, Escape puts it back; a refusal (the name is taken, not
 * allowed) is said under it. F2 in Files focuses it (FilesPanel) with the
 * base name selected. Rendered as a row (dt + dd) of the details' list.
 */
export function NameField({ item }: { item: FileEntry }) {
  const t = useTranslations("files.details");
  const rename = useRenameFile({ quiet: true });
  const { base, ext } = splitName(item.name, item.kind === "file");
  const [draft, setDraft] = useState(base);
  const [seen, setSeen] = useState(item.name);
  const [error, setError] = useState<string | null>(null);
  // The name changed (saved here, or elsewhere): show it.
  if (seen !== item.name) {
    setSeen(item.name);
    setDraft(base);
    setError(null);
  }
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const commit = () => {
    if (!draft.trim()) {
      setDraft(base);
      setError(null);
      return;
    }
    const name = joinName(draft, ext);
    if (name === item.name || rename.isPending) return;
    rename
      .mutateAsync({ id: item.id, name })
      .then(() => mounted.current && setError(null))
      // The details may have moved on to another file meanwhile: then a toast.
      .catch((e) => (mounted.current ? setError(errorMessage(e)) : toast.error(errorMessage(e))));
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      // Back to the saved name; this Escape does not also clear the list's selection.
      e.stopPropagation();
      setDraft(base);
      setError(null);
    }
  };
  const id = `file-name-${item.id}`;
  return (
    <>
      <dt className="self-center text-muted-foreground">
        <label htmlFor={id}>{t("name")}</label>
      </dt>
      <dd className="min-w-0">
        <div className="flex min-w-0 items-center gap-1">
          <input
            id={id}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={key}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            autoComplete="off"
            spellCheck={false}
            className={FIELD}
            data-file-name-input=""
            data-testid="file-name-input"
          />
          {ext && (
            <span className="shrink-0 text-sm text-muted-foreground" title={t("extensionKept", { ext })} data-testid="file-name-ext">
              {ext}
            </span>
          )}
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive" data-testid="file-name-error">
            {error}
          </p>
        )}
      </dd>
    </>
  );
}

/** Focus the name field of the details shown, the base name selected; false when there is none. */
export function focusNameField(root: ParentNode = document): boolean {
  const input = root.querySelector<HTMLInputElement>("[data-file-name-input]");
  if (!input) return false;
  input.focus();
  input.select();
  return true;
}
