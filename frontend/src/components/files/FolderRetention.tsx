"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Archive, Loader2, Lock } from "lucide-react";
import { ReauthPrompt } from "@/components/settings/ReauthDialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_RETENTION_YEARS, useRetentionReauthStore, useSetRetention } from "@/hooks/useFileRetention";
import { reauthenticateSecurity } from "@/hooks/useReauth";
import { errorMessage } from "@/lib/apiErrors";
import { formatDate } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import type { FileEntry } from "@/types/files";

/** The password again before a lock gets shorter or goes (the server asks). */
export function RetentionReauthDialog() {
  const t = useTranslations("files.retention");
  const open = useRetentionReauthStore((s) => s.pending !== null);
  if (!open) return null;
  return (
    <ReauthPrompt
      store={useRetentionReauthStore}
      reauthenticate={reauthenticateSecurity}
      title={t("reauthTitle")}
      description={t("reauthDescription")}
      idPrefix="retention-reauth"
    />
  );
}

/**
 * *Keep files for N years* for a folder: off, or 1 to 30 years. Saying how
 * long each file is held (the end of the year it was added, plus N), and
 * that a shorter time or off needs the password again.
 */
export function RetentionDialog({ folder, onClose }: { folder: FileEntry; onClose: () => void }) {
  const t = useTranslations("files.retention");
  const tc = useTranslations("common");
  const current = folder.retention_years ?? null;
  const [on, setOn] = useState(current !== null);
  const [years, setYears] = useState(String(current ?? 7));
  const set = useSetRetention();
  const value = Number(years);
  const valid = !on || (Number.isInteger(value) && value >= 1 && value <= MAX_RETENTION_YEARS);
  const next = on ? value : null;
  const shorter = current !== null && (next === null || next < current);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!valid || set.isPending) return;
    if (next === current) return onClose();
    set.mutate(
      { id: folder.id, years: next },
      {
        onSuccess: () => {
          toast.success(next === null ? t("offToast", { name: folder.name }) : t("setToast", { name: folder.name, years: next }));
          onClose();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  }

  return (
    <Dialog
      title={t("dialogTitle", { name: folder.name })}
      description={t("dialogDescription")}
      onClose={onClose}
      size="sm"
      testId="retention-dialog"
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="retention-form" size="sm" disabled={!valid || set.isPending}>
            {set.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {tc("save")}
          </Button>
        </>
      }
    >
      <form id="retention-form" onSubmit={submit} className="space-y-3">
        <fieldset className="space-y-2">
          <legend className="sr-only">{t("title")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="retention" checked={!on} onChange={() => setOn(false)} className="accent-primary" />
            {t("off")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="retention" checked={on} onChange={() => setOn(true)} className="accent-primary" />
            {t("keepFor")}
          </label>
        </fieldset>
        {on && (
          <div className="space-y-1.5">
            <Label htmlFor="retention-years">{t("years")}</Label>
            <Input
              id="retention-years"
              type="number"
              min={1}
              max={MAX_RETENTION_YEARS}
              step={1}
              inputMode="numeric"
              value={years}
              onChange={(e) => setYears(e.target.value)}
              className="w-24"
              autoFocus
            />
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t("rules")}</p>
        {shorter && (
          <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="retention-shorter">
            {t("shorterNeedsPassword")}
          </p>
        )}
      </form>
      <RetentionReauthDialog />
    </Dialog>
  );
}

/**
 * The retention part of a file's or folder's details: a folder's own lock
 * (with Change), or until when a file is kept.
 */
export function RetentionSection({ file }: { file: FileEntry }) {
  const t = useTranslations("files.retention");
  const [editing, setEditing] = useState(false);
  if (file.trashed_at !== null && file.kind === "folder") return null;
  if (file.kind === "file") {
    if (file.held_until == null) return null;
    return (
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="file-held-until">
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t("heldUntil", { date: formatDate(file.held_until * 1000) })}
      </p>
    );
  }
  const years = file.retention_years ?? null;
  return (
    <section data-testid="folder-retention">
      <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("title")}</h3>
      <div className="flex items-center gap-2 text-sm">
        <Archive className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">{years === null ? t("none") : t("keptYears", { years })}</span>
        <Button variant="outline" size="xs" onClick={() => setEditing(true)}>
          {years === null ? t("set") : t("change")}
        </Button>
      </div>
      {years !== null && <p className="mt-1 text-xs text-muted-foreground">{t("lockedHint")}</p>}
      {editing && <RetentionDialog folder={file} onClose={() => setEditing(false)} />}
    </section>
  );
}

/** A lock beside a folder with its own retention lock in the list. */
export function RetentionMark({ item }: { item: FileEntry }) {
  const t = useTranslations("files.retention");
  if (item.kind !== "folder" || item.retention_years == null) return null;
  const label = t("keptYears", { years: item.retention_years });
  return (
    <span title={label} className="shrink-0 text-muted-foreground" data-testid="retention-mark">
      <Lock className="size-3.5" aria-label={label} />
    </span>
  );
}
