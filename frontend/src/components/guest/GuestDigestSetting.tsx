"use client";

import { Switch } from "@/components/ui/switch";
import { useTranslations } from "@/lib/i18n";
import { useGuestDigest, useSetGuestDigest } from "@/hooks/useExternalPeople";

/**
 * A person outside Rave's daily mail about new files (backend
 * files::external_digest): at most one a night per sharer, only when
 * something new was shared with them. On by default; the link in the mail
 * turns it off too.
 */
export function GuestDigestSetting() {
  const t = useTranslations("guest");
  const q = useGuestDigest();
  const set = useSetGuestDigest();
  const on = set.isPending && set.variables !== undefined ? set.variables : (q.data?.on ?? true);
  return (
    <div className="max-w-sm space-y-1" data-testid="guest-digest">
      <h3 className="text-sm font-medium" id="guest-digest-label">
        {t("digestTitle")}
      </h3>
      <div className="flex items-start gap-3">
        <p className="flex-1 text-xs text-muted-foreground">{t("digestHint")}</p>
        <Switch checked={on} disabled={!q.data || set.isPending} onChange={(v) => set.mutate(v)} aria-labelledby="guest-digest-label" />
      </div>
      {set.isError && (
        <p className="text-xs text-destructive" role="alert">
          {t("digestFailed")}
        </p>
      )}
    </div>
  );
}
