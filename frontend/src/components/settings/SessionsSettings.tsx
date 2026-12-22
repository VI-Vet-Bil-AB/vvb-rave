"use client";

import { Laptop, LogOut, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useRevokeOtherSessions, useRevokeSession, useSessions, type SessionInfo } from "@/hooks/useSessions";
import { describeUserAgent, isMobileUserAgent } from "@/lib/userAgent";
import { formatAgo, formatDateTime } from "./format";
import { useTranslations } from "@/lib/i18n";
import { SettingsLoading, SettingsSection, StatusBadge } from "./SettingsUi";
import { confirmDialog } from "@/components/shared/ConfirmDialog";
import { NotificationPointer } from "./notifications/NotificationPointer";

/** Settings → Security → Sessions (the devices that get notifications are under Notifications). */
export function SessionsSettings() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const t = useTranslations("settings.sessions");

  const list = sessions.data ?? [];
  const others = list.filter((s) => !s.current).length;

  const signOut = async (s: SessionInfo) => {
    if (!(await confirmDialog({ message: t("confirmSignOut", { device: describeUserAgent(s.user_agent) }), confirmLabel: t("signOut"), destructive: true }))) return;
    revoke.mutate(s.id, {
      onSuccess: () => toast.success(t("signedOut")),
      onError: (e) => toast.error(t("signOutFailed", { error: e.message })),
    });
  };

  const signOutOthers = async () => {
    if (!(await confirmDialog({ message: t("confirmSignOutOthers"), confirmLabel: t("signOut"), destructive: true }))) return;
    revokeOthers.mutate(undefined, {
      onSuccess: (r) => toast.success(t("sessionsSignedOut", { count: r.signed_out })),
      onError: (e) => toast.error(t("signOutFailed", { error: e.message })),
    });
  };

  return (
    <>
      <SettingsSection
        id="setting-sessions"
        title={t("title")}
        description={t("description")}
        actions={
          others > 0 && (
            <Button variant="outline" size="sm" onClick={() => void signOutOthers()} disabled={revokeOthers.isPending}>
              <LogOut className="size-4" />
              {t("signOutOthers")}
            </Button>
          )
        }
      >
        {sessions.isLoading && (
          <div className="p-4">
            <SettingsLoading label={t("loading")} />
          </div>
        )}
        {sessions.isError && <p className="p-4 text-sm text-destructive">{t("loadFailed")}</p>}
        {list.map((s) => {
          const Icon = isMobileUserAgent(s.user_agent) ? Smartphone : Laptop;
          return (
            <div key={s.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center" data-testid="session-row">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <div className="mt-0.5 rounded-md bg-muted p-1.5 text-muted-foreground">
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium" title={s.user_agent || undefined}>
                      {describeUserAgent(s.user_agent)}
                    </span>
                    {s.current && <StatusBadge tone="ok">{t("thisDevice")}</StatusBadge>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[
                      s.ip || null,
                      s.created_at ? t("signedIn", { time: formatDateTime(s.created_at) }) : null,
                      s.current ? t("activeNow") : t("lastActive", { ago: formatAgo(s.last_active).toLocaleLowerCase() }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
              {!s.current && (
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start sm:self-center"
                  onClick={() => void signOut(s)}
                  disabled={revoke.isPending && revoke.variables === s.id}
                >
                  {t("signOut")}
                </Button>
              )}
            </div>
          );
        })}
      </SettingsSection>

      <NotificationPointer id="setting-push-devices-pointer" what="devices" target="setting-push-devices" />
    </>
  );
}
