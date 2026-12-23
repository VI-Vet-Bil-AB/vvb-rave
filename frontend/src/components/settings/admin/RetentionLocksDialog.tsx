"use client";

import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { confirmDialog } from "@/components/shared/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/Dialog";
import { useLiftRetentionLock, useUserRetentionLocks } from "@/hooks/useAdmin";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";

/**
 * Users → ⋯ → Retention locks: the user's folders that keep their files for
 * a number of years, each with Lift (for a lock set by mistake, or a user
 * who cannot sign in to change it). The user sees the lift in their
 * Activity log, and it is in the administrators' log.
 */
export function RetentionLocksDialog({ login, onClose }: { login: string; onClose: () => void }) {
  const t = useTranslations("settings.admin");
  const tr = useTranslations("files.retention");
  const tc = useTranslations("common");
  const locks = useUserRetentionLocks(login);
  const lift = useLiftRetentionLock();

  async function liftLock(folderId: number, path: string) {
    if (!(await confirmDialog({ message: t("confirmLiftRetention", { login, path }), confirmLabel: t("liftRetention"), destructive: true }))) return;
    try {
      await lift.mutateAsync({ login, folderId });
      toast.success(t("retentionLiftedToast", { login, path }));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const list = locks.data ?? [];
  return (
    <Dialog
      title={t("retentionLocksTitle", { login })}
      description={t("retentionLocksDescription")}
      onClose={onClose}
      size="sm"
      testId="retention-locks-dialog"
      footer={
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          {tc("close")}
        </Button>
      }
    >
      {locks.isLoading ? (
        <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label={tc("loading")} />
      ) : locks.error ? (
        <p className="text-sm text-destructive">{errorMessage(locks.error)}</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("retentionLocksEmpty")}</p>
      ) : (
        <ul className="divide-y">
          {list.map((l) => (
            <li key={l.folder_id} data-testid="retention-lock" className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium" title={l.path}>
                  {l.path}
                </div>
                <div className="text-xs text-muted-foreground">{tr("keptYears", { years: l.years })}</div>
              </div>
              <Button variant="outline" size="sm" disabled={lift.isPending} onClick={() => void liftLock(l.folder_id, l.path)}>
                {t("liftRetention")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
