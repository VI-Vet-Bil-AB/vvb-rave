import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/lib/apiErrors";
import type { MailImportUpload } from "@/types/generated/MailImportUpload";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPatchBytes: api.patch }));

import { resumableUpload, UploadAborted, uploadMailFile } from "../mailImportUpload";

const upload = (over: Partial<MailImportUpload> = {}): MailImportUpload => ({ id: "u1", name: "mail.mbox", size: 10, received: 0, complete: false, created_at: 0, ...over });
const file = (size = 10) => Object.assign(new Blob(["x".repeat(size)]), { name: "mail.mbox" });
const noWait = () => Promise.resolve();

/** A server that takes each chunk as sent. */
function acceptChunks() {
  api.patch.mockImplementation(async (_path: string, body: Blob, headers: Record<string, string>) => {
    const received = Number(headers["Upload-Offset"]) + body.size;
    return { status: 200, data: upload({ received, complete: received === 10 }) };
  });
}

describe("mail import upload", () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    api.patch.mockReset();
  });

  it("begins an upload and sends the file in chunks, each saying where it starts", async () => {
    api.post.mockResolvedValue(upload());
    acceptChunks();
    const seen: number[] = [];
    const done = await uploadMailFile(file(), { maxChunk: 4, onProgress: (r) => seen.push(r), pause: noWait });
    expect(api.post).toHaveBeenCalledWith("/mail-import/uploads", { name: "mail.mbox", size: 10 });
    expect(api.patch.mock.calls.map((c) => c[2]["Upload-Offset"])).toEqual(["0", "4", "8"]);
    expect(done.complete).toBe(true);
    expect(seen).toEqual([0, 4, 8, 10]);
  });

  it("goes on with an unfinished upload of the same file from where it stands", async () => {
    acceptChunks();
    const existing = resumableUpload([upload({ received: 6 }), upload({ id: "other", name: "x.mbox" })], { name: "mail.mbox", size: 10 });
    expect(existing?.id).toBe("u1");
    await uploadMailFile(file(), { existing, maxChunk: 4, pause: noWait });
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch.mock.calls.map((c) => c[2]["Upload-Offset"])).toEqual(["6"]);
    expect(resumableUpload([upload({ complete: true, received: 10 })], { name: "mail.mbox", size: 10 })).toBeUndefined();
  });

  it("follows the server when it has another amount (409), and retries a broken connection", async () => {
    api.post.mockResolvedValue(upload());
    let calls = 0;
    api.patch.mockImplementation(async (_p: string, body: Blob, headers: Record<string, string>) => {
      calls++;
      if (calls === 1) return { status: 409, data: upload({ received: 4 }) };
      if (calls === 2) throw new TypeError("Network error");
      const received = Number(headers["Upload-Offset"]) + body.size;
      return { status: 200, data: upload({ received, complete: received === 10 }) };
    });
    api.get.mockResolvedValue(upload({ received: 4 }));
    const done = await uploadMailFile(file(), { maxChunk: 4, pause: noWait });
    expect(done.received).toBe(10);
    expect(api.get).toHaveBeenCalledWith("/mail-import/uploads/u1", undefined);
    expect(api.patch.mock.calls.map((c) => c[2]["Upload-Offset"])).toEqual(["0", "4", "4", "8"]);
  });

  it("waits while an earlier request still writes to the upload (409 where the chunk starts), then goes on", async () => {
    api.post.mockResolvedValue(upload());
    let calls = 0;
    api.patch.mockImplementation(async (_p: string, body: Blob, headers: Record<string, string>) => {
      calls++;
      // Busy twice: the server has the 4 bytes of a stalled request, then lets go of them.
      if (calls === 2 || calls === 3) return { status: 409, data: upload({ received: 4 }) };
      const received = Number(headers["Upload-Offset"]) + body.size;
      return { status: 200, data: upload({ received, complete: received === 10 }) };
    });
    api.get.mockResolvedValueOnce(upload({ received: 4 })).mockResolvedValueOnce(upload({ received: 4 }));
    const waits: number[] = [];
    const done = await uploadMailFile(file(), { maxChunk: 4, pause: async (ms) => void waits.push(ms) });
    expect(done.received).toBe(10);
    expect(waits).toEqual([1000, 2000]);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.patch.mock.calls.map((c) => c[2]["Upload-Offset"])).toEqual(["0", "4", "4", "4", "8"]);
  });

  it("gives up when the upload stays busy", async () => {
    api.post.mockResolvedValue(upload());
    api.patch.mockResolvedValue({ status: 409, data: upload({ received: 0 }) });
    api.get.mockResolvedValue(upload({ received: 0 }));
    await expect(uploadMailFile(file(), { pause: noWait })).rejects.toMatchObject({ status: 409 });
    expect(api.patch).toHaveBeenCalledTimes(40);
  });

  it("gives up on a refusal, and stops when aborted", async () => {
    api.post.mockResolvedValue(upload());
    api.patch.mockRejectedValue(new ApiRequestError({ code: "MAIL_IMPORT_NO_ROOM" }, 507));
    await expect(uploadMailFile(file(), { pause: noWait })).rejects.toMatchObject({ code: "MAIL_IMPORT_NO_ROOM" });
    expect(api.patch).toHaveBeenCalledTimes(1);

    const abort = new AbortController();
    abort.abort();
    await expect(uploadMailFile(file(), { existing: upload(), signal: abort.signal, pause: noWait })).rejects.toBeInstanceOf(UploadAborted);
  });
});
