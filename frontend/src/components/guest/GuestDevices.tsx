"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Laptop, LogOut, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { confirmDialog } from "@/components/shared/ConfirmDialog";
import { formatAgo, formatDateTime } from "@/components/settings/format";
import { useEndGuestSession, useEndOtherGuestSessions, useGuestSessions } from "@/hooks/useGuestShare";
import { getDateFormat, setDateFormat, type DateFormat } from "@/lib/dateLocale";
import { errorMessage } from "@/lib/apiErrors";
import { describeUserAgent, isMobileUserAgent } from "@/lib/userAgent";
import { useTranslations } from "@/lib/i18n";

/** How dates are written (as Settings → Appearance; this browser only). */
export function GuestDateFormat() {
  const t = useTranslations("settings.appearance");
  const [value, setValue] = useState<DateFormat>(getDateFormat);
  return (
    <div className="space-y-1">
      <Label htmlFor="guest-date-format">{t("dateFormat")}</Label>
      <select
        id="guest-date-format"
        className="block h-9 rounded-md border bg-background px-2 text-sm"
        value={value}
        onChange={(e) => {
          const v = e.target.value as DateFormat;
          setValue(v);
          setDateFormat(v);
          // Dates are written when they are drawn: draw everything again.
          window.location.reload();
        }}
        data-testid="guest-date-format"
      >
        <option value="browser">{t("dateFormatBrowser")}</option>
        <option value="iso">{t("dateFormatIso")}</option>
      </select>
    </div>
  );
}

/**
 * Their signed-in browsers (only their own), this one marked: sign one out,
 * or every other one. Signing the others out renews this browser's session
 * (`onRenewed`), as a password change does.
 */
export function GuestDevices({ onRenewed }: { onRenewed: () => void }) {
  const t = useTranslations("settings.sessions");
  const tg = useTranslations("guest.devices");
  const sessions = useGuestSessions();
  const end = useEndGuestSession();
  const endOthers = useEndOtherGuestSessions();
  const list = sessions.data ?? [];

  const signOut = async (id: string, ua: string) => {
    if (!(await confirmDialog({ message: t("confirmSignOut", { device: describeUserAgent(ua) }), confirmLabel: t("signOut"), destructive: true }))) return;
    end.mutate(id, { onSuccess: () => toast.success(t("signedOut")), onError: (e) => toast.error(errorMessage(e)) });
  };
  const signOutOthers = async () => {
    if (!(await confirmDialog({ message: t("confirmSignOutOthers"), confirmLabel: t("signOut"), destructive: true }))) return;
    endOthers.mutate(undefined, {
      onSuccess: () => {
        toast.success(tg("othersSignedOut"));
        onRenewed();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section className="max-w-xl space-y-2" data-testid="guest-devices">
      <h3 className="text-sm font-medium">{tg("title")}</h3>
      <p className="text-xs text-muted-foreground">{tg("hint")}</p>
      {sessions.isError && <p className="text-sm text-destructive">{t("loadFailed")}</p>}
      <ul className="divide-y rounded-md border">
        {list.map((s) => {
          const Icon = isMobileUserAgent(s.user_agent) ? Smartphone : Laptop;
          return (
            <li key={s.id} className="flex items-center gap-3 px-3 py-2" data-testid="guest-device">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex items-center gap-2">
                  <span className="truncate">{describeUserAgent(s.user_agent)}</span>
                  {s.current && <span className="rounded bg-primary/10 px-1.5 text-xs text-primary">{t("thisDevice")}</span>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {[s.created_at ? t("signedIn", { time: formatDateTime(s.created_at) }) : null, s.current ? t("activeNow") : t("lastActive", { ago: formatAgo(s.last_active).toLocaleLowerCase() })]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              {!s.current && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={end.isPending}
                  aria-label={tg("signOutDevice", { device: describeUserAgent(s.user_agent) })}
                  onClick={() => void signOut(s.id, s.user_agent)}
                >
                  <LogOut className="size-4" />
                  {t("signOut")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {list.length > 1 && (
        <Button variant="outline" size="sm" disabled={endOthers.isPending} onClick={() => void signOutOthers()} data-testid="guest-sign-out-others">
          {t("signOutOthers")}
        </Button>
      )}
    </section>
  );
}
