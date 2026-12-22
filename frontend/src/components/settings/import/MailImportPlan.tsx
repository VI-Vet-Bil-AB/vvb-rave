"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useInspectMailFile, useStartMailImport } from "@/hooks/useMailImport";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { formatFileSize } from "@/lib/i18n/format";
import type { MailImportFolder } from "@/types/generated/MailImportFolder";
import type { MailImportInspectResponse } from "@/types/generated/MailImportInspectResponse";
import type { MailImportSourceBody } from "@/types/generated/MailImportSourceBody";
import { inputClass } from "../SettingsUi";

/** A folder can be imported (drafts never are: they have no target). */
const importable = (f: MailImportFolder) => f.target !== null;

/**
 * What a file would bring, before it starts: its folders with where each
 * goes here (ticked or not), an optional folder to put them under, and the
 * room the mail needs against the room in the mailbox. *Start* imports,
 * *Count only* runs a dry run; when it may not fit, *Start anyway* says so.
 */
export function MailImportPlan({
  source,
  name,
  onStarted,
  onCancel,
}: {
  source: MailImportSourceBody;
  name: string;
  onStarted: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("importExport.mailFile");
  const tc = useTranslations("common");
  const inspect = useInspectMailFile();
  const start = useStartMailImport();
  const [plan, setPlan] = useState<MailImportInspectResponse | null>(null);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [prefix, setPrefix] = useState("");
  // The server refused for room (507) although the plan looked like it fits: Start anyway then.
  const [refusedRoom, setRefusedRoom] = useState(false);
  const { mutate } = inspect;
  const look = (p?: string) =>
    mutate(
      { source, prefix: p?.trim() || undefined },
      {
        onSuccess: (r) => {
          setPlan(r);
          setPrefix(r.prefix ?? "");
        },
      },
    );
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    look();
    // Once, for this file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (inspect.isError && !plan) {
    return (
      <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">
        <p>{t("inspectFailed", { name, error: errorMessage(inspect.error) })}</p>
        <Button size="sm" variant="outline" onClick={onCancel}>
          {t("chooseAnother")}
        </Button>
      </div>
    );
  }
  if (!plan) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" />
        {t("inspecting", { name })}
      </p>
    );
  }

  const isChosen = (f: MailImportFolder) => importable(f) && (chosen[f.name] ?? f.chosen);
  const ticked = plan.folders.filter(isChosen);
  // An mbox (or a Takeout zip) stores at most its chosen folders; a .pst, the file.
  const needed = plan.format === "pst" ? plan.bytes_needed : ticked.reduce((n, f) => n + f.bytes, 0);
  const noRoom = refusedRoom || (plan.room !== null && needed > plan.room);
  const messages = ticked.reduce((n, f) => n + (f.messages ?? 0), 0);
  const countKnown = ticked.every((f) => f.messages !== null);

  const go = (opts: { dryRun?: boolean; force?: boolean }) =>
    start.mutate(
      {
        source,
        folders: plan.folders.map((f) => ({ name: f.name, chosen: isChosen(f) })),
        prefix: prefix.trim() || undefined,
        dry_run: opts.dryRun || undefined,
        force: opts.force || undefined,
      },
      {
        onSuccess: onStarted,
        onError: (e) => {
          if (e instanceof ApiRequestError && e.code === "MAIL_IMPORT_NO_ROOM") setRefusedRoom(true);
          else toast.error(errorMessage(e));
        },
      },
    );

  return (
    <div className="space-y-3 rounded-md border border-border bg-background p-3" data-testid="mail-import-plan">
      <div>
        <p className="text-sm font-medium">{plan.name}</p>
        <p className="text-xs text-muted-foreground">{t(`format.${plan.format}` as "format.mbox")}</p>
      </div>
      {plan.folders.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noFolders")}</p>
      ) : (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("foldersLegend")}</legend>
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border" data-testid="mail-import-folders">
            {plan.folders.map((f) => (
              <li key={f.name}>
                <label className={`flex items-start gap-2 px-3 py-2 text-sm ${importable(f) ? "cursor-pointer" : "opacity-60"}`}>
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-primary"
                    checked={isChosen(f)}
                    disabled={!importable(f)}
                    onChange={(e) => setChosen((c) => ({ ...c, [f.name]: e.target.checked }))}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{f.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {!importable(f)
                        ? t("notImported")
                        : f.labels
                          ? t("byLabels")
                          : t(f.new_here ? "intoNew" : "into", { folder: f.target ?? "" })}
                      {" · "}
                      {f.messages !== null ? t("messages", { count: f.messages }) : formatFileSize(f.bytes)}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 flex-1 text-xs text-muted-foreground">
          {t("prefix")}
          <input
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            onBlur={() => prefix.trim() !== (plan.prefix ?? "") && look(prefix)}
            onKeyDown={(e) => e.key === "Enter" && look(prefix)}
            placeholder={t("prefixPlaceholder")}
            className={`${inputClass} mt-1 w-full`}
            maxLength={200}
          />
        </label>
        {inspect.isPending && <Loader2 className="mb-2 size-4 animate-spin text-muted-foreground" />}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="mail-import-room">
        {countKnown && messages > 0 ? `${t("messages", { count: messages })} · ` : ""}
        {t("needed", { size: formatFileSize(needed) })}
        {plan.room !== null ? ` · ${t("room", { size: formatFileSize(plan.room) })}` : ""}
      </p>
      {noRoom && (
        <p className="flex items-start gap-2 rounded-md bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-300" role="alert" data-testid="mail-import-no-room">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {t("noRoom")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={ticked.length === 0 || start.isPending} onClick={() => go({ force: noRoom })} data-testid="mail-import-start">
          {start.isPending ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
          {noRoom ? t("startAnyway") : t("start")}
        </Button>
        <Button size="sm" variant="outline" disabled={ticked.length === 0 || start.isPending} onClick={() => go({ dryRun: true })} title={t("dryRunHint")}>
          {t("dryRunStart")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}
