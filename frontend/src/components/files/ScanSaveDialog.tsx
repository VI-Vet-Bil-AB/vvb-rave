"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Tag } from "lucide-react";
import { useFileDetail, useFilesSettings } from "@/hooks/useFiles";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  attachmentToFile,
  startScan,
  subscribePendingScan,
  takePendingScan,
  type ScanResult,
} from "@/lib/nativeBridge";
import {
  cleanScanName,
  initialScanFolder,
  lastScanFolder,
  rememberScanFolder,
  rememberScanPreset,
  scanProblem,
  scanStamp,
  scanUploadItems,
  usableScanFolders,
} from "@/lib/scan";
import { useUiStore } from "@/stores/useUiStore";
import { useUploadStore } from "@/stores/useUploadStore";
import type { ScanFolder } from "@/types/files";
import { FolderPickerDialog } from "./FolderPickerDialog";

export { useScanAvailable } from "@/hooks/useScanAvailable";

type OpenScan = { result: ScanResult; initial: number | null };

/**
 * *Scan* in Files: `run` asks the app for a scan, then the dialog asks where
 * it goes (the folder open) and its name. A scan the app started itself (its
 * shortcut) opens the dialog when Files is up, in the folder the last scan
 * went to (a scan folder's shortcut: with that scan folder chosen).
 * `folderId`: the folder open (null at the top or elsewhere).
 */
export function useScanFlow(folderId: number | null): { run: () => void; dialog: React.ReactNode } {
  const t = useTranslations("files.scan");
  const [open, setOpen] = useState<OpenScan | null>(null);
  const folderRef = useRef(folderId);
  useEffect(() => {
    folderRef.current = folderId;
  }, [folderId]);

  useEffect(() => {
    const take = () => {
      const result = takePendingScan();
      if (result) setOpen({ result, initial: lastScanFolder() ?? folderRef.current });
    };
    take();
    return subscribePendingScan(take);
  }, []);

  const run = useCallback(() => {
    void startScan().then((result) => {
      if (result.status === "ok") setOpen({ result, initial: folderRef.current });
      else {
        const problem = scanProblem(result.status);
        if (problem) toast.error(t(problem));
      }
    });
  }, [t]);

  const dialog = open ? <ScanSaveDialog {...open} onClose={() => setOpen(null)} /> : null;
  return { run, dialog };
}

/**
 * Where a scan goes and its name ("Scan 2026-12-22 14.05.pdf"): uploaded as
 * any upload (the tray shows it; OCR runs as for any file), and Files goes to
 * that folder. A remembered folder that is gone falls back to the top.
 *
 * The user's scan folders (Settings → Files) are chips on top: one chosen
 * moves the picker to its folder, and its tag goes on every file of the
 * scan. The one whose launcher shortcut started the scan is chosen, else the
 * one the last scan was saved with; going to another folder (or *Another
 * folder*) leaves them all unchosen. A scan folder whose folder is gone is
 * not offered.
 */
export function ScanSaveDialog({ result, initial, onClose }: OpenScan & { onClose: () => void }) {
  const settings = useFilesSettings();
  if (settings.isLoading) return null;
  return <ScanSaveForm result={result} initial={initial} onClose={onClose} folders={usableScanFolders(settings.data?.scan_folders)} />;
}

function ScanSaveForm({ result, initial, onClose, folders }: OpenScan & { onClose: () => void; folders: ScanFolder[] }) {
  const t = useTranslations("files.scan");
  const tf = useTranslations("files");
  const enqueue = useUploadStore((s) => s.enqueue);
  const fallbackName = useMemo(() => t("defaultName", { date: scanStamp(new Date()) }), [t]);
  const [name, setName] = useState(fallbackName);
  const files = useMemo(() => result.files.map(attachmentToFile).filter((f): f is File => f !== null), [result]);
  const [chosen, setChosen] = useState<ScanFolder | null>(() => initialScanFolder(folders, result.preset));
  const check = useFileDetail(chosen ? null : initial);
  const [at, setAt] = useState<number | null | undefined>(chosen ? chosen.folder_id : undefined);
  if (at === undefined && initial !== null && check.isLoading) return null;
  const start = initial !== null && (check.isError || check.data?.file.trashed_at) ? null : initial;
  const folder = at === undefined ? start : at;

  const choose = (f: ScanFolder | null) => {
    setChosen(f);
    if (f) setAt(f.folder_id);
  };
  const go = (next: number | null) => {
    setAt(next);
    if (chosen && chosen.folder_id !== next) setChosen(null);
  };

  const pick = (target: number | null) => {
    onClose();
    const items = scanUploadItems(cleanScanName(name, fallbackName), files);
    if (items.length === 0) {
      toast.error(t("failed"));
      return;
    }
    const preset = chosen && chosen.folder_id === target ? chosen : null;
    rememberScanFolder(target);
    rememberScanPreset(preset?.id ?? null);
    const tagId = preset?.tag?.id;
    enqueue({ items, emptyFolders: [] }, target, tagId ? { tagId } : undefined);
    useUiStore.getState().setFilesPlace(target === null ? null : String(target), true);
  };

  return (
    <FolderPickerDialog
      title={t("title")}
      confirmLabel={chosen ? t("saveTo", { name: chosen.name }) : tf("saveHere")}
      initial={start}
      folder={folder}
      onFolderChange={go}
      onPick={pick}
      onClose={onClose}
      testId="scan-save-dialog"
    >
      {folders.length > 0 && (
        <div>
          <div role="group" aria-label={t("presets")} className="flex flex-wrap gap-1.5" data-testid="scan-presets">
            {folders.map((f) => (
              <PresetChip key={f.id} label={f.name} active={chosen?.id === f.id} onClick={() => choose(f)} />
            ))}
            <PresetChip label={t("anotherFolder")} active={chosen === null} onClick={() => choose(null)} />
          </div>
          {chosen?.tag && (
            <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
              <Tag className="size-3 shrink-0" style={{ color: chosen.tag.color }} aria-hidden />
              {t("taggedWith", { tag: chosen.tag.name })}
            </p>
          )}
        </div>
      )}
      <div>
        <label htmlFor="scan-name" className="text-sm font-medium">
          {tf("name")}
        </label>
        <Input id="scan-name" className="mt-1.5" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        <p className="mt-1 text-xs text-muted-foreground">{result.method === "camera" ? t("hintCamera", { count: files.length }) : t("hintScanner")}</p>
      </div>
    </FolderPickerDialog>
  );
}

/** A scan folder (or *Another folder*) to choose: a toggle chip. */
function PresetChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex max-w-48 items-center rounded-full px-3 py-1 text-sm font-medium transition-colors",
        active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-accent",
      )}
    >
      <span className="truncate">{label}</span>
    </button>
  );
}
