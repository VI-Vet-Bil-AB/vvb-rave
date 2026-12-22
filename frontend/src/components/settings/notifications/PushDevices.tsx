"use client";

import { Bell, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { usePushDevices, useRemovePushDevice, type PushDevice } from "@/hooks/useSessions";
import { isNativeApp, postToApp, setNativeDeviceId } from "@/lib/nativeBridge";
import { describePushService } from "@/lib/userAgent";
import { useTranslations } from "@/lib/i18n";
import { confirmDialog } from "@/components/shared/ConfirmDialog";
import { formatDateTime } from "../format";
import { SettingsLoading, SettingsSection, StatusBadge } from "../SettingsUi";

/** Settings → Notifications → Your devices: every device that gets notifications, each to remove. */
export function PushDevices() {
  const devices = usePushDevices();
  const removeDevice = useRemovePushDevice();
  const t = useTranslations("settings.sessions");
  const tc = useTranslations("common");

  const remove = async (d: PushDevice) => {
    if (!(await confirmDialog({ message: t("confirmRemove"), confirmLabel: tc("remove"), destructive: true }))) return;
    removeDevice.mutate(d.id, {
      onSuccess: () => {
        // This very app: tell it too, or it registers again on its next start.
        if (d.service === "app" && d.current && isNativeApp()) {
          postToApp({ type: "push-disable" });
          setNativeDeviceId(null);
        }
        toast.success(t("deviceRemoved"));
      },
      onError: (e) => toast.error(t("removeFailed", { error: e.message })),
    });
  };

  return (
    <SettingsSection id="setting-push-devices" title={t("pushDevices")} description={t("pushDevicesDescription")}>
      {devices.isLoading && (
        <div className="p-4">
          <SettingsLoading label={t("loadingDevices")} />
        </div>
      )}
      {devices.data?.length === 0 && <p className="p-4 text-sm text-muted-foreground">{t("noDevices")}</p>}
      {devices.data?.map((d) => (
        <div key={d.id} className="flex items-center gap-3 p-4" data-testid="push-device-row">
          <div className="rounded-md bg-muted p-1.5 text-muted-foreground">
            <Bell className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{describePushService(d.service, d.name)}</span>
              {d.current && <StatusBadge tone="ok">{t("thisDevice")}</StatusBadge>}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("added", { time: formatDateTime(d.created_at) })}</p>
          </div>
          <button
            type="button"
            onClick={() => void remove(d)}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive"
            aria-label={t("removeDevice", { device: describePushService(d.service, d.name) })}
            title={tc("remove")}
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      ))}
    </SettingsSection>
  );
}
