/*
 * Scan in Files (Android app): the names a scan is uploaded under and the
 * folder it went to last. The scan itself comes from the app (lib/nativeBridge
 * startScan); FilesPanel asks for the folder and the name (ScanSaveDialog).
 */

import type { UploadItem } from "@/lib/filesUpload";
import type { ScanStatus } from "@/lib/nativeBridge";

/** A scan's time for its default name: "2026-12-22 14.05" (no colon: not every file system takes one). */
export function scanStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

const EXT_OF_TYPE: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

function extensionOf(file: File): string {
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1]?.toLowerCase();
  return fromName ?? EXT_OF_TYPE[file.type] ?? "bin";
}

/**
 * The name typed, as a file name: no folders (a slash would make one on
 * upload), no control characters, without the extension when one was typed.
 */
export function cleanScanName(name: string, fallback: string): string {
  let n = name.replace(/[/\\\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  n = n.replace(/\.(pdf|jpe?g|png|webp)$/i, "").trim();
  n = n.replace(/^\.+/, "").trim();
  return (n || fallback).slice(0, 200);
}

/** The scan's files under that name: "Name.pdf", or "Name (1).jpg", "Name (2).jpg" for a page each. */
export function scanUploadItems(base: string, files: File[]): UploadItem[] {
  return files.map((file, i) => {
    const name = files.length === 1 ? `${base}.${extensionOf(file)}` : `${base} (${i + 1}).${extensionOf(file)}`;
    return { file: new File([file], name, { type: file.type }), path: name };
  });
}

const LAST_FOLDER_KEY = "rave-scan-folder";

/** The folder the last scan went to (null: the top of My files), or undefined when none yet. */
export function lastScanFolder(): number | null | undefined {
  try {
    const raw = localStorage.getItem(LAST_FOLDER_KEY);
    if (raw === null) return undefined;
    if (raw === "top") return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

export function rememberScanFolder(folder: number | null): void {
  try {
    localStorage.setItem(LAST_FOLDER_KEY, folder === null ? "top" : String(folder));
  } catch {
    // not kept: the next scan starts in the folder open
  }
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

const LAST_PRESET_KEY = "rave-scan-preset";

/** The scan folder the last scan was saved with (null: another folder), or undefined when none yet. */
export function lastScanPreset(): string | null | undefined {
  try {
    const raw = localStorage.getItem(LAST_PRESET_KEY);
    if (raw === null) return undefined;
    return raw === "" ? null : raw;
  } catch {
    return undefined;
  }
}

export function rememberScanPreset(id: string | null): void {
  try {
    localStorage.setItem(LAST_PRESET_KEY, id ?? "");
  } catch {
    // not kept: the next scan starts without one chosen
  }
}

/** Scan folders a scan can go to: those whose folder is still there. */
export function usableScanFolders<T extends { broken: boolean }>(list: T[] | undefined): T[] {
  return (list ?? []).filter((f) => !f.broken);
}

/**
 * The scan folder the Save the scan dialog starts with: the one whose
 * launcher shortcut started the scan, else the one the last scan was saved
 * with; none when that one is gone (or broken), or the last scan went to
 * another folder.
 */
export function initialScanFolder<T extends { id: string; broken: boolean }>(list: T[] | undefined, fromShortcut: string | null | undefined): T | null {
  const usable = usableScanFolders(list);
  if (fromShortcut) return usable.find((f) => f.id === fromShortcut) ?? null;
  const last = lastScanPreset();
  return last ? (usable.find((f) => f.id === last) ?? null) : null;
}
