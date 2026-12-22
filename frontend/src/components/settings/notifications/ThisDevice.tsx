"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiPost } from "@/lib/api";
import { useNotifications } from "@/hooks/useNotifications";
import { usePushDevices } from "@/hooks/useSessions";
import { useServerCapability } from "@/hooks/usePgp";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { isNativeApp, nativeDeviceId, postToApp, setNativeDeviceId } from "@/lib/nativeBridge";
import { describePushService } from "@/lib/userAgent";
import { turnOffPushThisDevice, turnOnPushThisDevice, usePushThisDevice } from "@/lib/pushThisDevice";
import { SettingsRow, SettingsSection, StatusBadge } from "../SettingsUi";

/**
 * This device: in a browser, its permission and its own switch (the kinds
 * below stay the master for all devices); in the Android app, the app's
 * block. And a test notification to all devices.
 */
export function ThisDevice() {
  const t = useTranslations("settings.notifications");
  const { permission: browserPermission, requestPermission } = useNotifications();
  const thisDevice = usePushThisDevice();
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  // In the Android app the app shows the notifications, not the browser.
  const inApp = isNativeApp();

  const handleThisDevice = useCallback(
    async (on: boolean) => {
      setBusy(true);
      try {
        if (on) {
          await turnOnPushThisDevice();
          // Picks up the permission the browser was just given.
          await requestPermission();
        } else {
          await turnOffPushThisDevice();
        }
      } catch (e) {
        toast.error(t("updateFailed", { error: e instanceof Error ? e.message : String(e) }));
      } finally {
        setBusy(false);
        void qc.invalidateQueries({ queryKey: ["push-devices"] });
      }
    },
    [requestPermission, qc, t],
  );

  if (inApp) return <AppNotifications />;

  return (
    <SettingsSection title={t("sections.thisDevice")}>
      {thisDevice && browserPermission === "default" && (
        <SettingsRow label={t("permissionRequired")} description={t("permissionDescription")}>
          <Button size="sm" onClick={requestPermission}>
            {t("allow")}
          </Button>
        </SettingsRow>
      )}
      {browserPermission === "denied" && (
        <div className="bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-400">{t("blocked")}</div>
      )}
      <SettingsRow id="setting-notifications-this-device" label={t("thisDevice")} description={t("thisDeviceDescription")}>
        <Switch
          aria-label={t("thisDevice")}
          checked={thisDevice}
          onChange={(v) => void handleThisDevice(v)}
          disabled={busy || browserPermission === "denied"}
        />
      </SettingsRow>
      <TestNotification />
    </SettingsSection>
  );
}

/** Sends a push to all your devices after a delay, so you can lock the phone
 *  and see how long it takes to arrive (the body says when it was sent). */
function TestNotification() {
  const t = useTranslations("settings.notifications");
  const send = useCallback(
    async (delay: number) => {
      try {
        await apiPost("/push/test", { delay_secs: delay });
        toast.success(delay ? t("testScheduled", { count: delay / 60 }) : t("testSent"));
      } catch {
        toast.error(t("testFailed"));
      }
    },
    [t],
  );
  return (
    <SettingsRow id="setting-test-notification" label={t("testNotification")} description={t("testDescription")}>
      <div className="flex flex-wrap gap-2">
        {[0, 60, 120, 300].map((d) => (
          <Button key={d} variant="outline" size="sm" onClick={() => send(d)}>
            {d === 0 ? t("sendNow") : t("inMinutes", { count: d / 60 })}
          </Button>
        ))}
      </div>
    </SettingsRow>
  );
}

/** In the Android app: notifications come through the app, listed with its devices. */
function AppNotifications() {
  const t = useTranslations("settings.notifications");
  const available = useServerCapability("native_push", true);
  const devices = usePushDevices();
  const qc = useQueryClient();
  const appDevices = (devices.data ?? []).filter((d) => d.service === "app");
  const thisDevice = appDevices.find((d) => d.current);

  const turnOff = async () => {
    postToApp({ type: "push-disable" });
    const id = nativeDeviceId();
    try {
      if (id) await apiDelete(`/push/native/${encodeURIComponent(id)}`);
      setNativeDeviceId(null);
      toast.success(t("appDisabled"));
    } catch (e) {
      toast.error(t("appDisableFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
    void qc.invalidateQueries({ queryKey: ["push-devices"] });
  };

  return (
    <SettingsSection id="setting-app-notifications" title={t("appTitle")} description={t("appHandled")}>
      {!available ? (
        <p className="p-4 text-sm text-muted-foreground">{t("appUnavailable")}</p>
      ) : (
        <>
          {appDevices.map((d) => (
            <SettingsRow key={d.id} label={describePushService(d.service, d.name)}>
              {d.current && <StatusBadge tone="ok">{t("appThisDevice")}</StatusBadge>}
            </SettingsRow>
          ))}
          <SettingsRow label={t("appThisDevice")} description={thisDevice ? undefined : t("appNotRegistered")}>
            {thisDevice ? (
              <Button size="sm" variant="outline" onClick={() => void turnOff()}>
                {t("appDisable")}
              </Button>
            ) : (
              <Button size="sm" onClick={() => postToApp({ type: "push-enable" })}>
                {t("appEnable")}
              </Button>
            )}
          </SettingsRow>
        </>
      )}
      <TestNotification />
    </SettingsSection>
  );
}
