/*
 * A file for the mail import (Takeout, mbox, .eml, .pst) sent to
 * `/api/mail-import/uploads` in chunks (backend routes/mail_import.rs): each
 * chunk says where it starts (`Upload-Offset`), the server answers 409 with
 * where it stands when that is not so, and a broken connection goes on from
 * there. Only one chunk of an upload is written at a time: while an earlier
 * request still holds it (stalled, not yet given up by the server), the
 * server answers 409 where it stands and the browser waits and asks again.
 * A file chosen again (same name and size) continues its unfinished
 * upload instead of starting over.
 */

import { apiGet, apiPatchBytes, apiPost } from "@/lib/api";
import { ApiRequestError } from "@/lib/apiErrors";
import type { MailImportUpload } from "@/types/generated/MailImportUpload";

/** Small enough for steady progress and a cheap retry, well under the server's limit. */
export const CHUNK_BYTES = 8 * 1024 * 1024;
/** Tries of one chunk before giving up (the connection or a proxy down). */
const TRIES = 6;
/** Waits for a chunk still being written by an earlier request: longer than the server gives a stalled one (120 s). */
const BUSY_TRIES = 40;
const BUSY_WAIT_MS = 5000;

export class UploadAborted extends Error {
  constructor() {
    super("aborted");
    this.name = "UploadAborted";
  }
}

/** An unfinished upload of this same file (by name and size), to go on with. */
export function resumableUpload(uploads: MailImportUpload[] | undefined, file: Pick<File, "name" | "size">): MailImportUpload | undefined {
  return uploads?.find((u) => !u.complete && u.name === file.name && u.size === file.size);
}

/** Worth trying again: the request never got an answer, or a proxy or the server was briefly down. */
function transient(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  return e instanceof ApiRequestError && (e.status ?? 0) >= 500 && e.status !== 507;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new UploadAborted());
      },
      { once: true },
    );
  });

/**
 * Send `file`, from where `existing` stands (an unfinished upload of it) or
 * from the start. `onProgress` gets the bytes the server has; resolves with
 * the finished upload.
 */
export async function uploadMailFile(
  file: Blob & { name: string },
  {
    existing,
    maxChunk = CHUNK_BYTES,
    onProgress,
    signal,
    pause = sleep,
  }: {
    existing?: MailImportUpload;
    maxChunk?: number;
    onProgress?: (received: number, size: number) => void;
    signal?: AbortSignal;
    /** Waits between tries (tests pass a quicker one). */
    pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
  } = {},
): Promise<MailImportUpload> {
  let upload = existing ?? (await apiPost<MailImportUpload>("/mail-import/uploads", { name: file.name, size: file.size }));
  const chunk = Math.max(1, Math.min(CHUNK_BYTES, maxChunk));
  const path = `/mail-import/uploads/${encodeURIComponent(upload.id)}`;
  onProgress?.(upload.received, upload.size);
  let failures = 0;
  let busy = 0;
  while (upload.received < upload.size) {
    if (signal?.aborted) throw new UploadAborted();
    const at = upload.received;
    try {
      const { status, data } = await apiPatchBytes<MailImportUpload>(path, file.slice(at, Math.min(at + chunk, upload.size)), { "Upload-Offset": String(at) }, [409], signal);
      if (status === 409 && data.received === at) {
        // 409 where this chunk starts: an earlier request still writes to the upload; wait for it, then ask where it stands.
        if (++busy >= BUSY_TRIES) throw new ApiRequestError({ code: "MAIL_IMPORT_UPLOAD" }, 409);
        await pause(Math.min(BUSY_WAIT_MS, 1000 * 2 ** (busy - 1)), signal);
        upload = await apiGet<MailImportUpload>(path, signal).catch(() => upload);
        onProgress?.(upload.received, upload.size);
        continue;
      }
      // 409 elsewhere: the server has another amount (a chunk that arrived though its answer was lost): go on from there.
      upload = data;
      failures = 0;
      if (status !== 409) busy = 0;
    } catch (e) {
      if (signal?.aborted || (e instanceof DOMException && e.name === "AbortError")) throw new UploadAborted();
      if (!transient(e) || ++failures >= TRIES) throw e;
      await pause(1000 * 2 ** (failures - 1), signal);
      // Where it stands now (the chunk may have arrived after all).
      upload = await apiGet<MailImportUpload>(path, signal).catch(() => upload);
    }
    onProgress?.(upload.received, upload.size);
  }
  return upload;
}
