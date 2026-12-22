import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  attachmentToFile,
  clearPendingCompose,
  isAppHash,
  hasPendingScan,
  isNativeApp,
  onAppMessage,
  parseAppMessage,
  pendingCompose,
  postToApp,
  reportUnreadToApp,
  resetAppCapabilities,
  resetScanPresetsSent,
  sendScanPresets,
  resetUnreadReport,
  savePendingCompose,
  setNativeDeviceId,
  startScan,
  takePendingScan,
} from "../nativeBridge";
import { pushEndpointHeader } from "../pushSignOut";
import { installFakeBridge, type FakeBridge } from "@/test/fakeNativeBridge";

let bridge: FakeBridge | null = null;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  clearPendingCompose();
});

afterEach(() => {
  bridge?.remove();
  bridge = null;
});

describe("the Android app bridge", () => {
  it("is detected by window.RaveNative", () => {
    expect(isNativeApp()).toBe(false);
    postToApp({ type: "ready" }); // nothing happens outside the app
    bridge = installFakeBridge();
    expect(isNativeApp()).toBe(true);
    postToApp({ type: "ready" });
    expect(bridge.sent).toEqual([{ type: "ready" }]);
  });

  it("reports the unread count to the app only when it changes", () => {
    resetUnreadReport();
    reportUnreadToApp(3); // outside the app: nothing, and not remembered
    bridge = installFakeBridge();
    reportUnreadToApp(3);
    reportUnreadToApp(3);
    reportUnreadToApp(0);
    reportUnreadToApp(-1);
    reportUnreadToApp(12);
    expect(bridge.sent).toEqual([
      { type: "unread", count: 3 },
      { type: "unread", count: 0 },
      { type: "unread", count: 12 },
    ]);
  });

  it("takes only messages it knows, with the fields it needs", () => {
    expect(parseAppMessage("not json")).toBeNull();
    expect(parseAppMessage(JSON.stringify({ type: "eval", code: "x" }))).toBeNull();
    expect(parseAppMessage(JSON.stringify({ type: "push-registration", device_id: "d" }))).toBeNull();
    expect(
      parseAppMessage(JSON.stringify({ type: "push-registration", device_id: "d1", push_ref: "r", p256dh: "k", auth: "a", name: "Pixel 8" })),
    ).toEqual({ type: "push-registration", device_id: "d1", push_ref: "r", p256dh: "k", auth: "a", name: "Pixel 8" });
    expect(parseAppMessage(JSON.stringify({ type: "compose", to: "a@example.com", attachments: [{ name: "x" }, "junk", { data: "QQ" }] }))).toEqual({
      type: "compose",
      to: "a@example.com",
      cc: "",
      bcc: "",
      subject: "",
      body: "",
      attachments: [{ name: "attachment", type: "application/octet-stream", data: "QQ" }],
    });
    expect(parseAppMessage(JSON.stringify({ type: "back" }))).toEqual({ type: "back" });
    expect(parseAppMessage(JSON.stringify({ type: "resume" }))).toEqual({ type: "resume" });
  });

  it("opens only views of this app", () => {
    expect(isAppHash("#/mail/INBOX/12")).toBe(true);
    expect(isAppHash("#/calendar")).toBe(true);
    expect(isAppHash("#/settings/notifications")).toBe(true);
    expect(isAppHash("https://example.com/#/mail")).toBe(false);
    expect(isAppHash("javascript:alert(1)")).toBe(false);
    expect(isAppHash("#/mail/<img src=x>")).toBe(false);
    expect(isAppHash("#mail")).toBe(false);
    expect(isAppHash("#/nowhere")).toBe(false);
    expect(isAppHash(`#/mail/${"a".repeat(3000)}`)).toBe(false);
  });

  it("keeps a new message through the sign-in, for a while", () => {
    const req = { to: "a@example.com", cc: "", bcc: "", subject: "Hi", body: "", attachments: [] };
    savePendingCompose(req);
    expect(pendingCompose()).toEqual(req);
    clearPendingCompose();
    expect(pendingCompose()).toBeNull();
    sessionStorage.setItem("rave-pending-native-compose", JSON.stringify({ request: req, at: Date.now() - 31 * 60_000 }));
    expect(pendingCompose()).toBeNull();
  });

  it("turns attachments into files (base64 and base64url)", async () => {
    const f = attachmentToFile({ name: "a.txt", type: "text/plain", data: "aGVsbG8-Pz8_" })!;
    expect(f.name).toBe("a.txt");
    expect(f.type).toBe("text/plain");
    expect(new Uint8Array(await f.arrayBuffer())).toEqual(new Uint8Array([104, 101, 108, 108, 111, 62, 63, 63, 63]));
    expect(attachmentToFile({ name: "b", type: "x/y", data: "%%%" })).toBeNull();
  });

  it("names the app device on sign-out", async () => {
    bridge = installFakeBridge();
    expect(await pushEndpointHeader()).toEqual({});
    setNativeDeviceId("3f2b8c1e-0000-4000-8000-000000000001");
    expect(await pushEndpointHeader()).toEqual({ "X-Native-Device": "3f2b8c1e-0000-4000-8000-000000000001" });
  });
});

describe("in-app chat sign-in messages", () => {
  it("parses capabilities and bridge-login results, keeping only string fields", () => {
    expect(parseAppMessage(JSON.stringify({ type: "capabilities", bridge_login: true }))).toEqual({ type: "capabilities", bridge_login: true, scan: false });
    expect(parseAppMessage(JSON.stringify({ type: "capabilities", scan: true }))).toEqual({ type: "capabilities", bridge_login: false, scan: true });
    expect(parseAppMessage(JSON.stringify({ type: "capabilities" }))).toEqual({ type: "capabilities", bridge_login: false, scan: false });
    expect(
      parseAppMessage(JSON.stringify({ type: "bridge-login-result", id: "a", status: "ok", fields: { d: "xoxd-1", n: 5 } })),
    ).toEqual({ type: "bridge-login-result", id: "a", status: "ok", fields: { d: "xoxd-1" } });
    expect(parseAppMessage(JSON.stringify({ type: "bridge-login-result", id: "a", status: "weird" }))).toBeNull();
    expect(parseAppMessage(JSON.stringify({ type: "bridge-login-result", status: "ok" }))).toBeNull();
  });
});

describe("scan messages", () => {
  const PDF = { name: "scan.pdf", type: "application/pdf", data: "JVBERi0=" };

  afterEach(() => {
    takePendingScan();
  });

  it("parses scan results: files only when ok, an ok without files is an error", () => {
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "s1", status: "ok", method: "scanner", files: [PDF, { name: "x" }, null] }))).toEqual({
      type: "scan-result",
      id: "s1",
      status: "ok",
      method: "scanner",
      files: [PDF],
      preset: null,
    });
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "s1", status: "cancelled", method: "camera", files: [PDF] }))).toEqual({
      type: "scan-result",
      id: "s1",
      status: "cancelled",
      method: "camera",
      files: [],
      preset: null,
    });
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "s1", status: "ok", files: [] }))).toMatchObject({ status: "error", method: null });
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "s1", status: "ok", method: "magic", files: [PDF] }))).toMatchObject({ method: null });
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "s1", status: "too-large" }))).toMatchObject({ status: "too-large" });
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "s1", status: "weird" }))).toBeNull();
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", status: "ok", files: [PDF] }))).toBeNull();
  });

  it("asks the app for a scan and takes the answer to that request", async () => {
    bridge = installFakeBridge();
    const scanning = startScan();
    expect(bridge.sent).toHaveLength(1);
    const req = bridge.sent[0] as { type: string; id: string };
    expect(req.type).toBe("scan");
    bridge.send({ type: "scan-result", id: "someone-else", status: "cancelled" });
    bridge.send({ type: "scan-result", id: req.id, status: "ok", method: "scanner", files: [PDF] });
    await expect(scanning).resolves.toEqual({ status: "ok", method: "scanner", files: [PDF] });
    // An answer to a request is not a scan waiting for Files.
    expect(hasPendingScan()).toBe(false);
  });

  it("is unsupported outside the app", async () => {
    await expect(startScan()).resolves.toEqual({ status: "unsupported", method: null, files: [] });
  });

  it("keeps a scan the app started itself for Files, once", () => {
    bridge = installFakeBridge();
    const off = onAppMessage(() => {});
    bridge.send({ type: "scan-result", id: "", status: "cancelled", method: "scanner" });
    expect(hasPendingScan()).toBe(false);
    bridge.send({ type: "scan-result", id: "", status: "ok", method: "camera", files: [PDF] });
    expect(hasPendingScan()).toBe(true);
    expect(takePendingScan()).toEqual({ status: "ok", method: "camera", files: [PDF], preset: null });
    expect(takePendingScan()).toBeNull();
    off();
  });

  it("keeps the scan folder of the shortcut that started a scan, only for the app's own scans", () => {
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "", status: "ok", files: [PDF], preset: "a1b2c3" }))).toMatchObject({ preset: "a1b2c3" });
    // A page's own request has none; nor does an id that is not one.
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "s1", status: "ok", files: [PDF], preset: "a1b2c3" }))).toMatchObject({ preset: null });
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "", status: "ok", files: [PDF], preset: "../x" }))).toMatchObject({ preset: null });
    expect(parseAppMessage(JSON.stringify({ type: "scan-result", id: "", status: "ok", files: [PDF], preset: 7 }))).toMatchObject({ preset: null });

    bridge = installFakeBridge();
    const off = onAppMessage(() => {});
    bridge.send({ type: "scan-result", id: "", status: "ok", method: "scanner", files: [PDF], preset: "a1b2c3" });
    expect(takePendingScan()).toEqual({ status: "ok", method: "scanner", files: [PDF], preset: "a1b2c3" });
    off();
  });
});

describe("scan folders for the app's shortcuts", () => {
  afterEach(() => {
    resetAppCapabilities();
    resetScanPresetsSent();
  });

  it("tells an app that can scan, once per change, and again to a new page", () => {
    const private_ = { id: "a1b2c3", name: "Private" };
    // Outside the app, or an app that cannot scan: nothing.
    sendScanPresets([private_]);
    bridge = installFakeBridge();
    const off = onAppMessage(() => {});
    sendScanPresets([private_]);
    expect(bridge.sent).toEqual([]);

    bridge.send({ type: "capabilities", bridge_login: false, scan: true });
    sendScanPresets([{ ...private_, broken: false } as typeof private_]);
    sendScanPresets([private_]);
    expect(bridge.sent).toEqual([{ type: "scan-presets", presets: [private_] }]);
    sendScanPresets([]);
    expect(bridge.sent.at(-1)).toEqual({ type: "scan-presets", presets: [] });
    // The app says capabilities again after a new `ready`: it hears the list again.
    bridge.send({ type: "capabilities", bridge_login: false, scan: true });
    sendScanPresets([]);
    expect(bridge.sent).toHaveLength(3);
    off();
  });
});
