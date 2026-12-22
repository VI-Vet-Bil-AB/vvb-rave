"use client";

import { useState } from "react";
import { LogOut, Plus } from "lucide-react";
import { useAuthStore } from "@/stores/useAuthStore";
import { AddAccountModal } from "@/components/accounts/AddAccountModal";
import { Button } from "@/components/ui/button";
import { useSignOut } from "@/hooks/useSignOut";
import { useTranslations } from "@/lib/i18n";
import { SettingsRow, SettingsSection, StatusBadge } from "./SettingsUi";

/**
 * Settings → Security → Signed in here: the Rave accounts this browser is
 * signed in to, signing in to another Rave account and signing out (used
 * rarely, so kept here rather than in the side rail; with several, the
 * folder sidebar also shows a switcher). Other accounts whose mail comes
 * here are under Accounts, added with its + Add.
 */
export function SignedInHere() {
  const accounts = useAuthStore((s) => s.accounts);
  const activeAccountId = useAuthStore((s) => s.activeAccountId);
  const [showAdd, setShowAdd] = useState(false);
  const { signOut, signingOut } = useSignOut();
  const t = useTranslations("settings.account");

  return (
    <SettingsSection id="setting-accounts" title={t("accounts")} description={t("sectionDescription")}>
      {accounts.map((a) => (
        <div key={a.id} className="flex items-center gap-3 p-4" data-testid="signed-in-account">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium">
            {a.email.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{a.email}</div>
            <div className="truncate text-xs text-muted-foreground">{a.imapHost}</div>
          </div>
          {a.id === activeAccountId && <StatusBadge tone="ok">{t("active")}</StatusBadge>}
        </div>
      ))}
      <div className="p-4">
        <Button variant="outline" size="sm" onClick={() => setShowAdd(true)} data-testid="sign-in-another">
          <Plus className="size-4" /> {t("addAccount")}
        </Button>
      </div>
      <SettingsRow
        id="setting-sign-out"
        label={t("signOut")}
        description={accounts.length > 1 ? t("signOutAllDescription") : t("signOutDescription")}
      >
        <Button variant="outline" size="sm" onClick={signOut} disabled={signingOut}>
          <LogOut className="size-4" /> {accounts.length > 1 ? t("signOutAll") : t("signOut")}
        </Button>
      </SettingsRow>
      <AddAccountModal open={showAdd} onClose={() => setShowAdd(false)} />
    </SettingsSection>
  );
}
