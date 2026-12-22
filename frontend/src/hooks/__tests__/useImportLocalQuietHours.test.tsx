import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callsTo, json, stubChatServer } from "@/test/chatServer";
import { LOCAL_QUIET_HOURS_KEY } from "@/lib/doNotDisturb";
import { useImportLocalQuietHours, type NotificationPreferences } from "../useNotificationPreferences";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/pushThisDevice", () => ({ subscribeToPush: vi.fn(() => Promise.resolve(false)), usePushThisDevice: () => true }));
vi.mock("@/lib/nativeBridge", () => ({ isNativeApp: () => false }));

const PREFS: NotificationPreferences = {
  enabled: true,
  sound: true,
  folders: ["INBOX"],
  updated_at: "",
  dnd: { on: false, start: "22:00", end: "08:00" },
  dnd_saved: false,
};

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

function server(status = 200) {
  const fetchMock = stubChatServer({
    "GET /settings/notifications": () => json(200, PREFS),
    "PUT /settings/notifications": () => (status === 200 ? json(200, { ...PREFS, dnd_saved: true }) : json(status, { error: { code: "X", message: "x", status } })),
  });
  const puts = () => callsTo(fetchMock, "PUT", "/settings/notifications").map(([, init]) => JSON.parse(String(init?.body)));
  return { puts };
}

const keep = (v: object) => localStorage.setItem(LOCAL_QUIET_HOURS_KEY, JSON.stringify(v));

beforeEach(() => {
  localStorage.clear();
  vi.mocked(toast).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("quiet hours this browser kept, at app start", () => {
  it("are sent to the server once, said so, and the local copy goes", async () => {
    keep({ enabled: true, start: "23:00", end: "06:30" });
    const { puts } = server();
    const { rerender } = renderHook(({ p }) => useImportLocalQuietHours(p), { wrapper: wrapper(), initialProps: { p: PREFS } });
    await waitFor(() => expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).toBeNull());
    expect(puts()).toHaveLength(1);
    expect(puts()[0].dnd).toMatchObject({ on: true, start: "23:00", end: "06:30" });
    expect(toast).toHaveBeenCalledWith("Do not disturb now applies to all your devices");
    rerender({ p: { ...PREFS, dnd_saved: true } });
    expect(puts()).toHaveLength(1);
  });

  it("go out once when two places ask at the same time", async () => {
    keep({ enabled: true, start: "23:00", end: "06:30" });
    const { puts } = server();
    const w = wrapper();
    renderHook(() => {
      useImportLocalQuietHours(PREFS);
      useImportLocalQuietHours(PREFS);
    }, { wrapper: w });
    await waitFor(() => expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).toBeNull());
    expect(puts()).toHaveLength(1);
  });

  it("stay in the browser when the send fails (tried again at the next start)", async () => {
    keep({ enabled: true, start: "23:00", end: "06:30" });
    const { puts } = server(500);
    renderHook(() => useImportLocalQuietHours(PREFS), { wrapper: wrapper() });
    await waitFor(() => expect(puts()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).not.toBeNull();
    expect(toast).not.toHaveBeenCalled();
    // The next start sends them.
    const next = server();
    renderHook(() => useImportLocalQuietHours(PREFS), { wrapper: wrapper() });
    await waitFor(() => expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).toBeNull());
    expect(next.puts()).toHaveLength(1);
  });

  it("are dropped without a send when Do not disturb was saved already", async () => {
    keep({ enabled: true, start: "23:00", end: "06:30" });
    const { puts } = server();
    renderHook(() => useImportLocalQuietHours({ ...PREFS, dnd_saved: true }), { wrapper: wrapper() });
    await waitFor(() => expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).toBeNull());
    expect(puts()).toEqual([]);
  });

  it("wait while the settings are loading, and stay with a server that keeps no Do not disturb", async () => {
    keep({ enabled: true, start: "23:00", end: "06:30" });
    const { puts } = server();
    renderHook(() => useImportLocalQuietHours(undefined), { wrapper: wrapper() });
    renderHook(() => useImportLocalQuietHours({ ...PREFS, dnd: undefined }), { wrapper: wrapper() });
    await new Promise((r) => setTimeout(r, 0));
    expect(puts()).toEqual([]);
    expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).not.toBeNull();
  });

  it("are sent from the app's notifications hook (the mail page), not only from Settings", async () => {
    keep({ enabled: true, start: "21:00", end: "07:00" });
    const { puts } = server();
    const { useNotifications } = await import("../useNotifications");
    renderHook(() => useNotifications(), { wrapper: wrapper() });
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].dnd).toMatchObject({ on: true, start: "21:00", end: "07:00" });
  });
});
