"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/AlertDialog";
import { useAdminExternalAction, useAdminExternalUsers } from "@/hooks/useExternalPeople";
import { errorMessage } from "@/lib/apiErrors";
import { formatDateTime } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { SettingsSection, StatusBadge } from "../SettingsUi";

/**
 * Administration → Users → People outside Rave: every Files-only account on
 * the server (who invited them, how many shares), to disable, enable or
 * delete. Hidden while there are none.
 */
export function ExternalUsersAdmin() {
  const t = useTranslations("files.external");
  const q = useAdminExternalUsers();
  const act = useAdminExternalAction();
  const confirm = useConfirm();
  const people = q.data?.people ?? [];
  if (people.length === 0) return null;
  const run = (id: string, action: "disable" | "enable" | "delete") =>
    act.mutate({ id, action }, { onSuccess: () => toast.success(t(`admin.done.${action}`)), onError: (e) => toast.error(errorMessage(e)) });
  return (
    <SettingsSection id="setting-admin-external-users" title={t("peopleTitle")} description={t("admin.hint")}>
      {people.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="admin-external-user">
          <div className="min-w-0 flex-1 basis-48">
            <div className="text-sm font-medium break-all">
              {p.name} &lt;{p.email}&gt;
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {p.disabled ? (
                <StatusBadge tone="error">{t("status.disabled")}</StatusBadge>
              ) : !p.password_set ? (
                <StatusBadge tone="warn">{t("status.invited")}</StatusBadge>
              ) : (
                <StatusBadge tone="ok">{t("status.active")}</StatusBadge>
              )}
              <span>{p.last_login_at ? t("lastSignIn", { date: formatDateTime(p.last_login_at * 1000) }) : t("neverSignedIn")}</span>
              <span>{t("admin.invitedBy", { who: p.invited_by.map((i) => i.login).join(", ") || "—", count: p.shares })}</span>
            </div>
          </div>
          <div className="flex gap-1">
            <Button variant="outline" size="sm" disabled={act.isPending} onClick={() => run(p.id, p.disabled ? "enable" : "disable")}>
              {p.disabled ? t("admin.enable") : t("admin.disable")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={act.isPending}
              onClick={async () => {
                if (await confirm({ message: t("admin.deleteConfirm", { email: p.email }), confirmLabel: t("admin.delete"), destructive: true })) run(p.id, "delete");
              }}
            >
              {t("admin.delete")}
            </Button>
          </div>
        </div>
      ))}
    </SettingsSection>
  );
}
