"use client";

import { Button } from "@/components/ui/button";
import { useBoardAccounts } from "@/components/tasks/SharedBoard";
import { useChatSettingsShown } from "@/hooks/useChat";
import { useFilesEnabled } from "@/hooks/useFiles";
import { useSharingOverview, type SharingOverview } from "@/hooks/useSharing";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "../SettingsUi";
import { SharedWithMe } from "./SharedWithMe";
import { WhatIShare } from "./WhatIShare";
import { ExternalPeople } from "./ExternalPeople";

/**
 * Settings → My account → Sharing: everything others share with the
 * user and everything they share, across calendars, boards, Files and shared
 * mailboxes, with where each kind is shared from.
 */
export function SharingSettings() {
  const t = useTranslations("settings.sharing");
  const q = useSharingOverview();
  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <div id="setting-sharing-overview" className="scroll-mt-6 space-y-8" data-testid="sharing-overview">
        {q.isLoading ? (
          <SettingsLoading label={t("loading")} />
        ) : q.isError || !q.data ? (
          <p className="text-sm text-destructive" role="alert">
            {t("loadFailed", { error: errorMessage(q.error) })}
          </p>
        ) : (
          <>
            <SharedWithMe overview={q.data} />
            <WhatIShare overview={q.data} />
          </>
        )}
        {(q.data?.files_sharing ?? false) && <ExternalPeople />}
        <WhereToShare overview={q.data} />
      </div>
    </SettingsPage>
  );
}

/** Where each kind is shared from, with a way there. */
function WhereToShare({ overview }: { overview?: SharingOverview }) {
  const t = useTranslations("settings.sharing");
  const filesOn = useFilesEnabled();
  const boardAccounts = useBoardAccounts();
  const chatShown = useChatSettingsShown();
  const isAdmin = useAuthStore((s) => s.accounts.find((a) => a.id === s.activeAccountId)?.isAdmin ?? false);
  const go = (view: "calendar" | "tasks") => useUiStore.getState().setViewMode(view);
  const custom = overview?.custom_server ?? false;
  return (
    <SettingsSection id="setting-where-to-share" title={t("where")} description={t("whereHint")}>
      {!custom && (
        <SettingsRow id="sharing-how-calendar" label={t("kinds.calendar")} description={t("howCalendar")}>
          <Button variant="outline" size="sm" onClick={() => go("calendar")}>
            {t("openCalendar")}
          </Button>
        </SettingsRow>
      )}
      <SettingsRow
        id="setting-board-sharing"
        label={t("kinds.board")}
        description={boardAccounts.length > 0 ? t("howBoard") : chatShown ? t("boardNeedsChatOn") : t("boardNeedsChat")}
      >
        {boardAccounts.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => go("tasks")}>
            {t("openTasks")}
          </Button>
        )}
      </SettingsRow>
      {filesOn && !custom && (overview?.files_sharing ?? true) && (
        <SettingsRow id="setting-file-sharing" label={t("kinds.files")} description={t("howFiles")}>
          <Button variant="outline" size="sm" onClick={() => useUiStore.getState().setFilesPlace("sharing", true)}>
            {t("openInFiles")}
          </Button>
        </SettingsRow>
      )}
      <SettingsRow id="sharing-how-mailbox" label={t("kinds.mailbox")} description={isAdmin ? t("howMailboxAdmin") : t("howMailbox")}>
        {isAdmin && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              useUiStore.getState().setSettingsTab("users");
              focusSettingsTarget("setting-admin-shared");
            }}
            data-testid="sharing-admin-mailboxes"
          >
            {t("openUsers")}
          </Button>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
