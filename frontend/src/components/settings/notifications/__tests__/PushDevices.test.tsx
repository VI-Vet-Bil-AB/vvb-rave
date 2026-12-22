import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeBridge } from "@/test/fakeNativeBridge";
import { nativeDeviceId, setNativeDeviceId } from "@/lib/nativeBridge";
import { answerConfirm } from "@/test/confirm";
import { PushDevices } from "../PushDevices";

const h = vi.hoisted(() => ({
  removeDevice: vi.fn(),
  devices: [] as unknown[],
}));

vi.mock("@/hooks/useSessions", () => ({
  usePushDevices: () => ({ data: h.devices, isLoading: false }),
  useRemovePushDevice: () => ({ mutate: h.removeDevice, isPending: false }),
}));

const now = Math.floor(Date.now() / 1000);

describe("Settings → Notifications → devices that get notifications", () => {
  beforeEach(() => {
    h.removeDevice.mockReset();
    h.devices = [
      { id: "d1", service: "fcm.googleapis.com", created_at: now - 1000, current: false },
      { id: "d2", service: "updates.push.services.mozilla.com", created_at: now - 100, current: true },
    ];
  });

  it("has the row search lands on", () => {
    render(<PushDevices />);
    expect(document.getElementById("setting-push-devices")).not.toBeNull();
    expect(screen.getByText("Devices that get notifications")).toBeDefined();
  });

  it("lists push devices and removes one", async () => {
    render(<PushDevices />);
    const rows = screen.getAllByTestId("push-device-row");
    expect(within(rows[0]).getByText("Chrome or Android")).toBeDefined();
    expect(within(rows[1]).getByText("This device")).toBeDefined();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Remove Chrome or Android" }));
    await answerConfirm("Remove");
    expect(h.removeDevice).toHaveBeenCalledWith("d1", expect.anything());
  });

  it("tells the app to stop when this app device is removed", async () => {
    h.removeDevice.mockImplementation((_id: string, opts: { onSuccess?: () => void }) => opts.onSuccess?.());
    h.devices = [
      { id: "app-other", service: "app", name: "Tablet", platform: "android", created_at: now - 500, current: false },
      { id: "app-this", service: "app", name: "Pixel 8", platform: "android", created_at: now - 100, current: true },
    ];
    const bridge = installFakeBridge();
    setNativeDeviceId("3f2b8c1e-0000-4000-8000-000000000001");
    try {
      render(<PushDevices />);
      const rows = screen.getAllByTestId("push-device-row");
      // Another app device: no message to this app.
      fireEvent.click(within(rows[0]).getByRole("button", { name: /Remove/ }));
      await answerConfirm("Remove");
      expect(h.removeDevice).toHaveBeenCalledWith("app-other", expect.anything());
      expect(bridge.sent.filter((m) => m.type === "push-disable")).toHaveLength(0);
      // This one: removed on the server, and the app is told.
      fireEvent.click(within(rows[1]).getByRole("button", { name: /Remove/ }));
      await answerConfirm("Remove");
      expect(h.removeDevice).toHaveBeenCalledWith("app-this", expect.anything());
      expect(bridge.sent.filter((m) => m.type === "push-disable")).toHaveLength(1);
      expect(nativeDeviceId()).toBeNull();
    } finally {
      bridge.remove();
      setNativeDeviceId(null);
    }
  });
});
