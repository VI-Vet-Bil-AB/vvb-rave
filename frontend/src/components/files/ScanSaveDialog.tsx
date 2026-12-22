"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useFileDetail } from "@/hooks/useFiles";
import { useTranslations } from "@/lib/i18n";
import {
  appCapabilities,
  attachmentToFile,
  startScan,
  subscribeAppCapabilities,
  subscribePendingScan,
  takePendingScan,
  type ScanResult,
  type ScanStatus,
} from "@/lib/nativeBridge";
import { cleanScanName, lastScanFolder, rememberScanFolder, scanStamp, scanUploadItems } from "@/lib/scan";
import { useUiStore } from "@/stores/useUiStore";
import { useUploadStore } from "@/stores/useUploadStore";
import { FolderPickerDialog } from "./FolderPickerDialog";

/** Whether the Android app can scan (its `capabilities`); never in a browser. */
export function useScanAvailable(): boolean {
  return useSyncExternalStore(subscribeAppCapabilities, () => appCapabilities().scan, () => false);
}

type OpenScan = { result: ScanResult; initial: number | null };

/**
 * *Scan* in Files: `run` asks the app for a scan, then the dialog asks where
 * it goes (the folder open) and its name. A scan the app started itself (its
 * shortcut) opens the dialog when Files is up, in the folder the last scan
 * went to. `folderId`: the folder open (null at the top or elsewhere).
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

/** The message for a scan that brought nothing (none when the user cancelled). */
export function scanProblem(status: ScanStatus): "busy" | "unsupported" | "tooLarge" | "failed" | null {
  switch (status) {
    case "ok":
    case "cancelled":
      return null;
    case "busy":
      return "busy";
    case "unsupported":
      return "unsupported";
    case "too-large":
      return "tooLarge";
    default:
      return "failed";
  }
}

/**
 * Where a scan goes and its name ("Scan 2026-12-22 14.05.pdf"): uploaded as
 * any upload (the tray shows it; OCR runs as for any file), and Files goes to
 * that folder. A remembered folder that is gone falls back to the top.
 */
export function ScanSaveDialog({ result, initial, onClose }: OpenScan & { onClose: () => void }) {
  const t = useTranslations("files.scan");
  const tf = useTranslations("files");
  const enqueue = useUploadStore((s) => s.enqueue);
  const fallbackName = useMemo(() => t("defaultName", { date: scanStamp(new Date()) }), [t]);
  const [name, setName] = useState(fallbackName);
  const files = useMemo(() => result.files.map(attachmentToFile).filter((f): f is File => f !== null), [result]);
  const check = useFileDetail(initial);
  if (initial !== null && check.isLoading) return null;
  const start = initial !== null && (check.isError || check.data?.file.trashed_at) ? null : initial;

  const pick = (folder: number | null) => {
    onClose();
    const items = scanUploadItems(cleanScanName(name, fallbackName), files);
    if (items.length === 0) {
      toast.error(t("failed"));
      return;
    }
    rememberScanFolder(folder);
    enqueue({ items, emptyFolders: [] }, folder);
    useUiStore.getState().setFilesPlace(folder === null ? null : String(folder), true);
  };

  return (
    <FolderPickerDialog title={t("title")} confirmLabel={tf("saveHere")} initial={start} onPick={pick} onClose={onClose} testId="scan-save-dialog">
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
