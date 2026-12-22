import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeBridge, type FakeBridge } from "@/test/fakeNativeBridge";

const h = vi.hoisted(() => ({
  devices: [] as unknown[],
  nativePush: true,
  apiDelete: vi.fn(),
}));

vi.mock("@/hooks/useNotificationPreferences", () => ({
  useImportLocalQuietHours: () => {},
  useNotificationPreferences: () => ({ data: { enabled: true, sound: false, folders: ["INBOX"] }, isLoading: false }),
  useUpdateNotificationPreferences: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/useFolders", () => ({ useFolders: () => ({ data: { folders: [{ name: "INBOX" }] } }) }));
vi.mock("@/hooks/useNotifications", () => ({ useNotifications: () => ({ permission: "default", requestPermission: vi.fn() }) }));
vi.mock("@/hooks/useSessions", () => ({ usePushDevices: () => ({ data: h.devices, isLoading: false }), useRemovePushDevice: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/usePgp", () => ({ useServerCapability: () => h.nativePush }));
vi.mock("@/lib/api", () => ({ apiPost: vi.fn(), apiGet: vi.fn(async () => ({})), apiDelete: (path: string) => h.apiDelete(path) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { NotificationSettings } from "../NotificationSettings";
import { describePushService } from "@/lib/userAgent";
import { nativeDeviceId, setNativeDeviceId } from "@/lib/nativeBridge";

let bridge: FakeBridge | null = null;
const renderIt = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

beforeEach(() => {
  h.devices = [];
  h.nativePush = true;
  h.apiDelete.mockReset().mockResolvedValue({});
  localStorage.clear();
});

afterEach(() => {
  bridge?.remove();
  bridge = null;
});

describe("notifications in the Android app", () => {
  it("in a browser: asks for the browser's permission", () => {
    renderIt(<NotificationSettings />);
    expect(screen.getByText("Browser permission required")).toBeDefined();
    expect(screen.queryByText("Notifications in the app")).toBeNull();
  });

  it("in the app: no browser permission, the app turns them on", () => {
    bridge = installFakeBridge();
    renderIt(<NotificationSettings />);
    expect(screen.queryByText("Browser permission required")).toBeNull();
    expect(screen.getByText("Notifications in the app")).toBeDefined();
    expect(screen.getByText("Not turned on on this device.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(bridge.sent).toEqual([{ type: "push-enable" }]);
  });

  it("lists the app device and turns it off", async () => {
    bridge = installFakeBridge();
    setNativeDeviceId("3f2b8c1e-0000-4000-8000-000000000001");
    h.devices = [
      { id: "w1", service: "fcm.googleapis.com", created_at: 1, current: false },
      { id: "n1", service: "app", created_at: 2, current: true, name: "Pixel 8", platform: "android" },
    ];
    renderIt(<NotificationSettings />);
    // Listed in the app block and among all devices that get notifications.
    expect(screen.getAllByText("Pixel 8 (Rave app)")).toHaveLength(2);
    fireEvent.click(within(document.getElementById("setting-app-notifications")!).getByRole("button", { name: "Turn off" }));
    expect(bridge.sent).toEqual([{ type: "push-disable" }]);
    await waitFor(() => expect(h.apiDelete).toHaveBeenCalledWith("/push/native/3f2b8c1e-0000-4000-8000-000000000001"));
    await waitFor(() => expect(nativeDeviceId()).toBeNull());
  });

  it("says so when the server has no relay", () => {
    bridge = installFakeBridge();
    h.nativePush = false;
    renderIt(<NotificationSettings />);
    expect(screen.getByText("This server does not send notifications to the app.")).toBeDefined();
  });

  it("in the app: sound and vibration are the phone's, per kind, with no switch", () => {
    bridge = installFakeBridge();
    renderIt(<NotificationSettings />);
    expect(screen.getByText("Sound and vibration")).toBeDefined();
    expect(screen.queryByRole("switch", { name: "Notification sound" })).toBeNull();
  });

  it("names app devices in the device list", () => {
    expect(describePushService("app", "Pixel 8")).toBe("Pixel 8 (Rave app)");
    expect(describePushService("app")).toBe("Rave app");
  });
});
