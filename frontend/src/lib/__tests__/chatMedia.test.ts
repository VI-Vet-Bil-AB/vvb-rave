import { describe, expect, it } from "vitest";
import { chatDownloadName, chatFileForm, chatMediaUrl, chatPickLimit, chatUploadLimit, checkChatFile, DEFAULT_CHAT_UPLOAD, fitBox, isInlineImage, mayNotKeep, msgtypeFor, previewSiteLabel, withoutUnfurlFallback } from "@/lib/chatMedia";
import type { ChatState, RoomFeatures } from "@/types/chat";

const MAX = 50 * 1024 * 1024;

const FEATURES: RoomFeatures = {
  file: {
    "m.image": { mime_types: { "image/jpeg": 2, "image/png": 2, "image/webp": -1 }, max_size: 1000 },
    "m.file": { mime_types: { "*/*": 2 }, max_size: 5000 },
    "m.audio": { mime_types: { "audio/*": 1 } },
  },
};

describe("chat media helpers", () => {
  it("picks the message type by file type", () => {
    expect(msgtypeFor("image/jpeg")).toBe("m.image");
    expect(msgtypeFor("VIDEO/mp4")).toBe("m.video");
    expect(msgtypeFor("audio/ogg; codecs=opus")).toBe("m.audio");
    expect(msgtypeFor("application/pdf")).toBe("m.file");
    expect(msgtypeFor("")).toBe("m.file");
  });

  it("shows only raster pictures in the page", () => {
    expect(isInlineImage("image/png")).toBe(true);
    expect(isInlineImage("image/svg+xml")).toBe(false);
    expect(isInlineImage("text/html")).toBe(false);
    expect(isInlineImage(null)).toBe(false);
  });

  it("checks files against the room's features like the server", () => {
    expect(checkChatFile(FEATURES, { type: "image/jpeg", size: 500 }, MAX)).toBeNull();
    expect(checkChatFile(FEATURES, { type: "image/jpeg", size: 1001 }, MAX)).toEqual({ reason: "tooLarge", max: 1000 });
    expect(checkChatFile(FEATURES, { type: "image/webp", size: 1 }, MAX)).toEqual({ reason: "notAllowed" });
    expect(checkChatFile(FEATURES, { type: "image/bmp", size: 1 }, MAX)).toEqual({ reason: "notAllowed" });
    expect(checkChatFile(FEATURES, { type: "application/zip", size: 10 }, MAX)).toBeNull();
    expect(checkChatFile(FEATURES, { type: "", size: 10 }, MAX)).toBeNull();
    expect(checkChatFile(FEATURES, { type: "audio/mpeg", size: 10 }, MAX)).toBeNull();
    expect(checkChatFile(FEATURES, { type: "video/mp4", size: 10 }, MAX)).toEqual({ reason: "notAllowed" });
    // No features: only this server's limit.
    expect(checkChatFile(null, { type: "video/mp4", size: 10 }, MAX)).toBeNull();
    expect(checkChatFile({ reply: 2 }, { type: "video/mp4", size: 10 }, MAX)).toBeNull();
    expect(checkChatFile(null, { type: "video/mp4", size: MAX + 1 }, MAX)).toEqual({ reason: "tooLarge", max: MAX });
    // The account's limit counts before the network's larger one.
    expect(checkChatFile(FEATURES, { type: "application/zip", size: 4000 }, 3000)).toEqual({ reason: "tooLarge", max: 3000 });
  });

  it("takes the account's limit from the chat state", () => {
    const state = { mode: "internal", server_name: null, connected: true, user_id: null, bridges_available: true, max_upload: 2000, unkept_from: 100, external: { max_upload: 5000, user_id: null, device_id: null, homeserver: "https://matrix.example.com", server_name: null, auth: null } } as unknown as ChatState;
    expect(chatUploadLimit(state, { account: "main" })).toBe(2000);
    expect(chatUploadLimit(state, {})).toBe(2000);
    expect(chatUploadLimit(state, { account: "external" })).toBe(5000);
    expect(chatPickLimit(state)).toBe(5000);
    // Older servers say nothing: 50 MB as before.
    expect(chatUploadLimit(null, { account: "main" })).toBe(DEFAULT_CHAT_UPLOAD);
    expect(chatUploadLimit({ ...state, max_upload: undefined }, {})).toBe(DEFAULT_CHAT_UPLOAD);
  });

  it("offers not keeping large files only in bridged chats of this server's account", () => {
    const state = { unkept_from: 100 } as unknown as ChatState;
    expect(mayNotKeep(state, { network: "whatsapp", account: "main" }, 100)).toBe(true);
    expect(mayNotKeep(state, { network: "whatsapp" }, 100)).toBe(true);
    expect(mayNotKeep(state, { network: "whatsapp", account: "main" }, 99)).toBe(false);
    expect(mayNotKeep(state, { network: null, account: "main" }, 1000)).toBe(false);
    expect(mayNotKeep(state, { network: "matrix", account: "external" }, 1000)).toBe(false);
    expect(mayNotKeep(state, { network: "whatsapp", account: "external" }, 1000)).toBe(false);
    expect(mayNotKeep({ unkept_from: null } as unknown as ChatState, { network: "whatsapp", account: "main" }, 1000)).toBe(false);
    expect(mayNotKeep(null, { network: "whatsapp", account: "main" }, 1000)).toBe(false);
  });

  it("builds media URLs and the upload form", () => {
    expect(chatMediaUrl("!r:example.com", "$e1")).toBe("/api/chat/rooms/!r%3Aexample.com/media/%24e1");
    expect(chatMediaUrl("!r:example.com", "$e1", { thumbnail: true })).toMatch(/\?thumbnail=1$/);
    expect(chatMediaUrl("!r:example.com", "$e1", { download: true })).toMatch(/\?download=1$/);

    const file = new File(["x"], "a.png", { type: "image/png" });
    const form = chatFileForm(file, { width: 640, height: 480, thumbnail: { blob: new Blob(["t"], { type: "image/jpeg" }), width: 320, height: 240 } });
    expect((form.get("file") as File).name).toBe("a.png");
    expect(form.get("width")).toBe("640");
    expect(form.get("thumbnail_width")).toBe("320");
    expect(form.get("duration")).toBeNull();
    expect(form.get("keep")).toBeNull();
    expect(chatFileForm(file, {}, { keep: false }).get("keep")).toBe("0");
    expect(chatFileForm(file, {}, { keep: true }).get("keep")).toBeNull();
  });

  it("fits pictures in a box, keeping their shape", () => {
    expect(fitBox(1600, 1200)).toEqual({ width: 320, height: 240 });
    expect(fitBox(100, 50)).toEqual({ width: 100, height: 50 });
    expect(fitBox(1000, 10)).toEqual({ width: 320, height: 48 });
    expect(fitBox(null, 10)).toBeNull();
  });
});

describe("withoutUnfurlFallback", () => {
  it("drops only a trailing picture-only unfurl quote", () => {
    expect(withoutUnfurlFallback("x\n\n> 400x216px image", "<p>x</p><br><blockquote>400x216px image<br></blockquote>")).toEqual({ body: "x", formatted: "<p>x</p>" });
    expect(withoutUnfurlFallback("x", null)).toEqual({ body: "x", formatted: null });
    // A quote someone wrote stays, and so does one in the middle.
    expect(withoutUnfurlFallback("> a 400x216px image of me", "<blockquote>a 400x216px image of me</blockquote>").formatted).toBe(
      "<blockquote>a 400x216px image of me</blockquote>",
    );
    expect(withoutUnfurlFallback("", "<blockquote>400x216px image</blockquote><p>after</p>").formatted).toBe("<blockquote>400x216px image</blockquote><p>after</p>");
  });
});

describe("chatDownloadName", () => {
  const ts = new Date(2026, 11, 10, 15, 22, 33).getTime();
  it("keeps a real name, adding an extension only when it has none", () => {
    expect(chatDownloadName("report.pdf", "m.file", "application/pdf", ts, "Slack")).toBe("report.pdf");
    expect(chatDownloadName("Screenshot", "m.image", "image/png", ts, "Slack")).toBe("Screenshot.png");
  });
  it("names photos the network sent without a name as WhatsApp's app does", () => {
    expect(chatDownloadName("image.jpg", "m.image", "image/jpeg", ts, "WhatsApp")).toBe("WhatsApp Image 2026-12-10 at 15.22.33.jpg");
    expect(chatDownloadName("image", "m.image", "image/jpeg", ts, "Telegram")).toBe("Telegram Image 2026-12-10 at 15.22.33.jpg");
    expect(chatDownloadName(null, "m.video", "video/mp4", null, null)).toBe("Video.mp4");
  });
  it("puts the name in the download URL", () => {
    expect(chatMediaUrl("!r:example.com", "$e", { download: true, name: "a b.jpg" })).toContain("?download=1&name=a%20b.jpg");
  });
});

describe("previewSiteLabel", () => {
  it("shows a site name, but not one that reads as another site's address", () => {
    expect(previewSiteLabel("Example", "example.com")).toBe("Example");
    expect(previewSiteLabel("YouTube", "www.youtube.com")).toBe("YouTube");
    expect(previewSiteLabel("paypal.com", "evil.example")).toBeNull();
    expect(previewSiteLabel("example.com", "news.example.com")).toBe("example.com");
    expect(previewSiteLabel("example.com", "example.com")).toBeNull();
    expect(previewSiteLabel(null, "example.com")).toBeNull();
    expect(previewSiteLabel("  ", "example.com")).toBeNull();
  });
});
