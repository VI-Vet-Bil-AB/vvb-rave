/**
 * The bridge to the Android app (a WebView shell around this page).
 *
 * The app injects `window.RaveNative` (androidx.webkit addWebMessageListener,
 * only for this origin and the main frame): `postMessage(string)` sends to the
 * app, `onmessage` receives from it. Every message is a JSON string with a
 * `type`:
 *
 * Page → app
 * - `ready`: the app shell is up (signed in or not).
 * - `push-enable` / `push-disable`: the user turned app notifications on/off.
 * - `push-registered` `{ok, error?}`: answer to `push-registration`.
 * - `back-result` `{handled}`: answer to `back`.
 * - `can-go-back` `{value}`: whenever that changes (for predictive back).
 * - `unread` `{count}`: the unread count (as in the tab title) whenever it
 *   changes while the page is open; the app sets its icon badge from it.
 * - `print` `{title, html}`: print a message (the app's WebView has no
 *   window.print). `html` is the sandboxed print document from
 *   buildPrintFrameDocument (strict CSP, no script); the JSON is at most
 *   NATIVE_PRINT_MAX_CHARS. The app renders it in a WebView of its own without
 *   JavaScript and hands it to Android's print service.
 * - `bridge-login` `{id, network, name, url, user_agent, fields, extract_js}`:
 *   a chat bridge's cookies step; the app opens `url` (https only) in a
 *   WebView of its own, picks the fields (the step's spec) out of cookies,
 *   localStorage, request headers and `extract_js`, and answers
 *   `bridge-login-result`. One at a time; only if `capabilities` said so.
 * - `scan` `{id}`: scan a document for Files (Google's document scanner, or
 *   the camera without it); the app answers `scan-result`. One at a time;
 *   only if `capabilities` said so.
 * - `scan-presets` `{presets: [{id, name}]}`: the user's scan folders
 *   (Settings → Files), in order, without the broken ones; sent when
 *   `capabilities` says `scan` and whenever the list changes (an empty list
 *   when there are none). The app makes a launcher shortcut of each, as
 *   many as the launcher takes; it forgets them on sign-out and *Change
 *   server*.
 *
 * App → page
 * - `push-registration` `{device_id, push_ref, p256dh, auth, name}`: the page
 *   registers it with the server (`POST /api/push/native`) with its session.
 * - `compose` `{to, cc, bcc, subject, body, attachments: [{name, type, data}]}`:
 *   open a new message (kept through a sign-in, like a mailto: link).
 * - `open` `{hash}`: go to an in-app view (`#/…`, checked).
 * - `back`: close the top-most thing (a dialog, compose, the reading pane on
 *   phones) and answer whether there was one.
 * - `resume`: the app came back after a while in the background (the page may
 *   not have seen visibilitychange); it reconnects and refetches mail as on
 *   coming back visible (see lib/mailResume).
 * - `capabilities` `{bridge_login, scan}`: after each `ready` (older apps send
 *   nothing, or no `scan`): what this app can do.
 * - `bridge-login-result` `{id, status, fields?}`: `status` ok (with
 *   `fields`, id → value as stored), cancelled, busy, unsupported or error.
 * - `scan-result` `{id, status, method?, files?: [{name, type, data}]}`:
 *   `status` ok (with `files`, base64: one PDF from the scanner, or one JPEG
 *   a page from the camera), cancelled, busy, unsupported, too-large or
 *   error; `method` scanner or camera. `id` "" is a scan the app started
 *   itself (its *Scan* shortcut): it waits as the pending scan (below) for
 *   Files to take it. `preset`: the scan folder whose shortcut started it
 *   (only with `id` ""); Files saves into that folder with its tag.
 */

import { hashToView } from "@/lib/urlState";

type Bridge = {
  postMessage: (message: string) => void;
  onmessage: ((event: { data: unknown }) => void) | null;
};

export type ComposeAttachment = { name: string; type: string; data: string };

export type ComposeRequest = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  attachments: ComposeAttachment[];
  /** From Android's share sheet (not a mailto: link): may go to a chat instead. */
  share?: boolean;
};

export type PushRegistration = {
  device_id: string;
  push_ref: string;
  p256dh: string;
  auth: string;
  name: string;
};

export type AppMessage =
  | ({ type: "push-registration" } & PushRegistration)
  | ({ type: "compose" } & ComposeRequest)
  | { type: "open"; hash: string }
  | { type: "back" }
  | { type: "resume" }
  | { type: "capabilities"; bridge_login: boolean; scan: boolean }
  | { type: "bridge-login-result"; id: string; status: BridgeLoginStatus; fields: Record<string, string> }
  | ({ type: "scan-result"; id: string } & ScanResult);

export type BridgeLoginStatus = "ok" | "cancelled" | "busy" | "unsupported" | "error";
const LOGIN_STATUSES: BridgeLoginStatus[] = ["ok", "cancelled", "busy", "unsupported", "error"];

export type ScanStatus = "ok" | "cancelled" | "busy" | "unsupported" | "too-large" | "error";
const SCAN_STATUSES: ScanStatus[] = ["ok", "cancelled", "busy", "unsupported", "too-large", "error"];
/** The document scanner (one PDF), or the camera (a JPEG a page). */
export type ScanMethod = "scanner" | "camera";
export type ScanResult = {
  status: ScanStatus;
  method: ScanMethod | null;
  files: ComposeAttachment[];
  /** The scan folder whose launcher shortcut started the scan (the app's own scans only). */
  preset?: string | null;
};
/** A scan's files as the app sends them (base64): its limit is 50 MB in all. */
const SCAN_MAX_CHARS = 70_000_000;

function bridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  const b = (window as unknown as { RaveNative?: Bridge }).RaveNative;
  return typeof b === "undefined" || b === null ? null : b;
}

/** Whether this page runs inside the Android app. */
export function isNativeApp(): boolean {
  return bridge() !== null;
}

/** Send a message to the app (nothing outside it). */
export function postToApp(message: { type: string } & Record<string, unknown>): void {
  try {
    bridge()?.postMessage(JSON.stringify(message));
  } catch {
    // The app went away (page unloading).
  }
}

let lastUnread: number | null = null;

/**
 * Tell the app the unread count (for its icon badge): only inside the app,
 * and only when it changed since the last report.
 */
export function reportUnreadToApp(count: number): void {
  if (!isNativeApp()) return;
  const n = Math.max(0, Math.floor(count));
  if (n === lastUnread) return;
  lastUnread = n;
  postToApp({ type: "unread", count: n });
}

/** For tests: forget the last reported count. */
export function resetUnreadReport(): void {
  lastUnread = null;
}

const str = (v: unknown, max = 100_000): string => (typeof v === "string" ? v.slice(0, max) : "");

/** A message from the app, checked; null when it is not one we know. */
export function parseAppMessage(raw: unknown): AppMessage | null {
  let m: Record<string, unknown>;
  try {
    m = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown>);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  switch (m.type) {
    case "push-registration": {
      const r = {
        device_id: str(m.device_id, 64),
        push_ref: str(m.push_ref, 1024),
        p256dh: str(m.p256dh, 200),
        auth: str(m.auth, 100),
        name: str(m.name, 100),
      };
      if (!r.device_id || !r.push_ref || !r.p256dh || !r.auth) return null;
      return { type: "push-registration", ...r };
    }
    case "compose": {
      const list = Array.isArray(m.attachments) ? m.attachments : [];
      const attachments = list
        .filter((a): a is Record<string, unknown> => !!a && typeof a === "object")
        .map((a) => ({ name: str(a.name, 255) || "attachment", type: str(a.type, 200) || "application/octet-stream", data: str(a.data, 50_000_000) }))
        .filter((a) => a.data !== "");
      return {
        type: "compose",
        to: str(m.to, 10_000),
        cc: str(m.cc, 10_000),
        bcc: str(m.bcc, 10_000),
        subject: str(m.subject, 1000),
        body: str(m.body),
        attachments,
        ...(m.share === true ? { share: true } : {}),
      };
    }
    case "open":
      return typeof m.hash === "string" ? { type: "open", hash: m.hash } : null;
    case "back":
      return { type: "back" };
    case "resume":
      return { type: "resume" };
    case "capabilities":
      return { type: "capabilities", bridge_login: m.bridge_login === true, scan: m.scan === true };
    case "bridge-login-result": {
      const status = LOGIN_STATUSES.find((x) => x === m.status);
      if (typeof m.id !== "string" || !status) return null;
      const fields: Record<string, string> = {};
      if (m.fields && typeof m.fields === "object") {
        for (const [k, v] of Object.entries(m.fields as Record<string, unknown>)) if (typeof v === "string" && v.length <= 65_536) fields[k] = v;
      }
      return { type: "bridge-login-result", id: m.id, status, fields };
    }
    case "scan-result": {
      const status = SCAN_STATUSES.find((x) => x === m.status);
      if (typeof m.id !== "string" || m.id.length > 100 || !status) return null;
      const method = m.method === "scanner" || m.method === "camera" ? m.method : null;
      const preset = m.id === "" && typeof m.preset === "string" && /^[\w-]{1,32}$/.test(m.preset) ? m.preset : null;
      const list = status === "ok" && Array.isArray(m.files) ? m.files : [];
      let total = 0;
      const files: ComposeAttachment[] = [];
      for (const f of list) {
        if (!f || typeof f !== "object") continue;
        const a = f as Record<string, unknown>;
        if (typeof a.data !== "string" || a.data === "") continue;
        total += a.data.length;
        if (total > SCAN_MAX_CHARS) return { type: "scan-result", id: m.id, status: "too-large", method, files: [], preset };
        files.push({ name: str(a.name, 255) || "scan", type: str(a.type, 200) || "application/octet-stream", data: a.data });
      }
      // "ok" without a file is nothing scanned.
      if (status === "ok" && files.length === 0) return { type: "scan-result", id: m.id, status: "error", method, files, preset };
      return { type: "scan-result", id: m.id, status, method, files, preset };
    }
    default:
      return null;
  }
}

/** Only a view of this app (`#/mail/INBOX/12`, `#/calendar`, ...): never another page or a script. */
export function isAppHash(hash: string): boolean {
  if (hash.length > 2048 || !/^#\/[^\s<>"'`\\]*$/.test(hash)) return false;
  return hashToView(hash) !== null;
}

type Handler = (message: AppMessage) => void;
const handlers = new Set<Handler>();

/**
 * Receive the app's messages (one listener on the bridge, fanned out).
 * Returns the unsubscribe function; a no-op outside the app.
 */
export function onAppMessage(handler: Handler): () => void {
  const b = bridge();
  if (!b) return () => {};
  handlers.add(handler);
  b.onmessage = (event) => {
    const message = parseAppMessage(event?.data);
    if (!message) return;
    if (message.type === "capabilities") {
      // A new page in the app (or the app again): it hears the scan folders anew.
      lastScanPresets = null;
      setCapabilities({ bridgeLogin: message.bridge_login, scan: message.scan });
    }
    // A scan nobody here asked for (the app's shortcut, or a page reloaded meanwhile): kept for Files.
    if (message.type === "scan-result" && !scanWaiting.has(message.id) && message.status === "ok") setPendingScan(message);
    for (const h of [...handlers]) h(message);
  };
  return () => {
    handlers.delete(handler);
  };
}

// --- the app device, for sign-out (X-Native-Device) and Settings ----------

const DEVICE_KEY = "rave-native-device";

export function nativeDeviceId(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
}

export function setNativeDeviceId(id: string | null): void {
  try {
    if (id) localStorage.setItem(DEVICE_KEY, id);
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    // Not kept: sign-out then cannot name this device; the server drops it with the last session.
  }
}

// --- a compose request waiting for the sign-in ------------------------------

const PENDING_KEY = "rave-pending-native-compose";
const PENDING_MAX_AGE_MS = 30 * 60_000;
// Attachments may be too big for session storage: also kept in memory (the
// sign-in does not reload the page).
let pendingInMemory: { request: ComposeRequest; at: number } | null = null;

export function savePendingCompose(request: ComposeRequest): void {
  pendingInMemory = { request, at: Date.now() };
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pendingInMemory));
  } catch {
    try {
      // Without the attachments, at least the text survives a reload.
      sessionStorage.setItem(PENDING_KEY, JSON.stringify({ request: { ...request, attachments: [] }, at: Date.now() }));
    } catch {
      // only in memory
    }
  }
}

export function pendingCompose(): ComposeRequest | null {
  let found = pendingInMemory;
  if (!found) {
    try {
      const raw = sessionStorage.getItem(PENDING_KEY);
      found = raw ? (JSON.parse(raw) as { request: ComposeRequest; at: number }) : null;
    } catch {
      found = null;
    }
  }
  if (!found || typeof found.at !== "number" || Date.now() - found.at > PENDING_MAX_AGE_MS) {
    clearPendingCompose();
    return null;
  }
  return found.request;
}

export function clearPendingCompose(): void {
  pendingInMemory = null;
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // nothing kept
  }
}

/** An attachment from the app (base64, also base64url) as a file. */
export function attachmentToFile(a: ComposeAttachment): File | null {
  try {
    const b64 = a.data.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
    const raw = atob(b64 + "===".slice((b64.length + 3) % 4));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new File([bytes], a.name, { type: a.type });
  } catch {
    return null;
  }
}

// --- what the app can do (its `capabilities` message) ----------------------

export type AppCapabilities = { bridgeLogin: boolean; scan: boolean };
const NO_CAPABILITIES: AppCapabilities = { bridgeLogin: false, scan: false };
let capabilities = NO_CAPABILITIES;
/** The scan folders the app was last told (sendScanPresets), as JSON. */
let lastScanPresets: string | null = null;
const capabilityListeners = new Set<() => void>();

function setCapabilities(c: AppCapabilities): void {
  if (c.bridgeLogin === capabilities.bridgeLogin && c.scan === capabilities.scan) return;
  capabilities = c;
  for (const l of [...capabilityListeners]) l();
}

/** The app's capabilities (none outside the app, or from an older app). */
export function appCapabilities(): AppCapabilities {
  return capabilities;
}

/** For useSyncExternalStore. */
export function subscribeAppCapabilities(listener: () => void): () => void {
  capabilityListeners.add(listener);
  return () => {
    capabilityListeners.delete(listener);
  };
}

/** For tests: forget what the app said. */
export function resetAppCapabilities(): void {
  capabilities = NO_CAPABILITIES;
}

// --- signing in to a chat network in the app (a bridge's cookies step) ------

export type BridgeLoginField = {
  id: string;
  required?: boolean;
  pattern?: string;
  sources?: { type: string; name: string; cookie_domain?: string; request_url_regex?: string }[];
};

export type BridgeLoginRequest = {
  network: string;
  /** Shown in the app's top bar. */
  name: string;
  url: string;
  userAgent?: string;
  fields: BridgeLoginField[];
  extractJs?: string;
};

export type BridgeLoginResult = { status: BridgeLoginStatus; fields: Record<string, string> };

let loginSeq = 0;

/**
 * Open the network's sign-in page in the app and wait for the fields it
 * found. The values only come back here; the caller submits them to the
 * bridge as the step's answer.
 */
export function startBridgeLogin(req: BridgeLoginRequest): Promise<BridgeLoginResult> {
  const id = `login-${Date.now().toString(36)}-${++loginSeq}`;
  return new Promise((resolve) => {
    if (!isNativeApp()) {
      resolve({ status: "unsupported", fields: {} });
      return;
    }
    const off = onAppMessage((m) => {
      if (m.type !== "bridge-login-result" || m.id !== id) return;
      off();
      resolve({ status: m.status, fields: m.fields });
    });
    postToApp({
      type: "bridge-login",
      id,
      network: req.network,
      name: req.name,
      url: req.url,
      user_agent: req.userAgent ?? null,
      fields: req.fields,
      extract_js: req.extractJs ?? null,
    });
  });
}

// --- scanning a document for Files ------------------------------------------

/** Scan requests waiting for their answer (their results are not pending scans). */
const scanWaiting = new Set<string>();
let scanSeq = 0;

/**
 * Scan a document in the app (only when `capabilities.scan`): its files, or
 * why there are none. Outside the app: unsupported.
 */
export function startScan(): Promise<ScanResult> {
  const id = `scan-${Date.now().toString(36)}-${++scanSeq}`;
  return new Promise((resolve) => {
    if (!isNativeApp()) {
      resolve({ status: "unsupported", method: null, files: [] });
      return;
    }
    scanWaiting.add(id);
    const off = onAppMessage((m) => {
      if (m.type !== "scan-result" || m.id !== id) return;
      off();
      scanWaiting.delete(id);
      resolve({ status: m.status, method: m.method, files: m.files });
    });
    postToApp({ type: "scan", id });
  });
}

/** A scan that came without a request, waiting for Files (in memory: it may be large). */
export type PendingScan = ScanResult & { at: number };
const PENDING_SCAN_MAX_AGE_MS = 30 * 60_000;
let pendingScan: PendingScan | null = null;
const pendingScanListeners = new Set<() => void>();

function setPendingScan(r: ScanResult): void {
  pendingScan = { status: r.status, method: r.method, files: r.files, preset: r.preset ?? null, at: Date.now() };
  for (const l of [...pendingScanListeners]) l();
}

/** The scan waiting for Files, taken (once); null when none or too old. */
export function takePendingScan(): ScanResult | null {
  const p = pendingScan;
  pendingScan = null;
  if (!p || Date.now() - p.at > PENDING_SCAN_MAX_AGE_MS) return null;
  return { status: p.status, method: p.method, files: p.files, preset: p.preset ?? null };
}

/** Whether a scan waits for Files. */
export function hasPendingScan(): boolean {
  return pendingScan !== null;
}

/** Told when a scan arrives that waits for Files. */
export function subscribePendingScan(listener: () => void): () => void {
  pendingScanListeners.add(listener);
  return () => {
    pendingScanListeners.delete(listener);
  };
}

// --- scan folders as the app's launcher shortcuts ---------------------------

export type ScanPreset = { id: string; name: string };

/**
 * Tell the app the user's scan folders (it makes launcher shortcuts of
 * them): only when it can scan, and only when the list changed since it was
 * last told.
 */
export function sendScanPresets(presets: ScanPreset[]): void {
  if (!isNativeApp() || !capabilities.scan) return;
  const list = presets.map((p) => ({ id: p.id, name: p.name }));
  const key = JSON.stringify(list);
  if (key === lastScanPresets) return;
  lastScanPresets = key;
  postToApp({ type: "scan-presets", presets: list });
}

/** For tests: forget the list the app was told. */
export function resetScanPresetsSent(): void {
  lastScanPresets = null;
}
