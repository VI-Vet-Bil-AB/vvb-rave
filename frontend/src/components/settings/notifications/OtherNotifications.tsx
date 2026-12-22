"use client";

import { CalendarDays } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { NotificationPreferences } from "@/hooks/useNotificationPreferences";
import { useUpdateNotificationPreferences } from "@/hooks/useNotificationPreferences";
import { useBoardLevels, useSetBoardNotify, type BoardLevel } from "@/hooks/useTaskComments";
import { errorMessage } from "@/lib/apiErrors";
import { goToView } from "@/lib/crossView";
import { useTranslations } from "@/lib/i18n";
import { BoardNotifyLevelSelect, useBoardLevelHint } from "@/components/tasks/BoardNotifyLevel";
import { SettingsRow } from "../SettingsUi";
import { KindBlock } from "./KindBlock";

type Switches = Pick<NotificationPreferences, "enabled" | "reminders_enabled" | "boards_enabled" | "notices_enabled">;
type SwitchKey = "reminders_enabled" | "boards_enabled" | "notices_enabled";

/** A kind's switch: what the server says, else (an older server) mail's, which used to gate it. */
export function kindOn(prefs: Switches, key: SwitchKey): boolean {
  return prefs[key] ?? prefs.enabled;
}

function useSaveSwitch() {
  const t = useTranslations("settings.notifications");
  const update = useUpdateNotificationPreferences();
  return (key: SwitchKey, on: boolean) => update.mutate({ [key]: on }, { onError: (e) => toast.error(t("updateFailed", { error: e.message })) });
}

/**
 * Calendar and task reminders: one switch; where reminders are set is
 * pointed to (each event, each calendar's ⋯ → Reminders, each task).
 */
export function ReminderNotifications({ prefs }: { prefs: Switches }) {
  const t = useTranslations("settings.notifications");
  const save = useSaveSwitch();
  return (
    <KindBlock
      id="setting-reminder-notifications"
      label={t("rows.reminders")}
      description={t("rows.remindersDescription")}
      on={kindOn(prefs, "reminders_enabled")}
      onChange={(v) => save("reminders_enabled", v)}
    >
      <SettingsRow label={<span className="font-normal">{t("rows.remindersEvents")}</span>} className="pl-8">
        <Button variant="outline" size="sm" onClick={() => goToView("calendar")}>
          <CalendarDays className="size-4" />
          {t("rows.openCalendar")}
        </Button>
      </SettingsRow>
      <SettingsRow label={<span className="font-normal">{t("rows.remindersTasks")}</span>} className="pl-8" />
    </KindBlock>
  );
}

/** Shared boards: one switch, and each board's level (as in its people dialog). */
export function BoardNotifications({ prefs }: { prefs: Switches }) {
  const t = useTranslations("settings.notifications");
  const save = useSaveSwitch();
  const on = kindOn(prefs, "boards_enabled");
  const boards = useBoardLevels(true);
  return (
    <KindBlock id="setting-board-notifications" label={t("rows.boards")} description={t("rows.boardsDescription")} on={on} onChange={(v) => save("boards_enabled", v)}>
      {boards.data?.length === 0 && <p className="p-4 pl-8 text-sm text-muted-foreground">{t("rows.boardsNone")}</p>}
      {boards.data?.map((b) => <BoardRow key={b.list_id} board={b} disabled={!on} />)}
    </KindBlock>
  );
}

function BoardRow({ board, disabled }: { board: BoardLevel; disabled: boolean }) {
  const t = useTranslations("settings.notifications");
  const hint = useBoardLevelHint();
  const set = useSetBoardNotify(board.list_id);
  return (
    <SettingsRow label={board.name} description={hint(board.level)} className="py-3 pl-8">
      <BoardNotifyLevelSelect
        ariaLabel={t("rows.boardLevel", { name: board.name })}
        value={board.level}
        disabled={disabled || set.isPending}
        onChange={(l) => set.mutate(l, { onError: (err) => toast.error(errorMessage(err)) })}
      />
    </SettingsRow>
  );
}

/** About the account: new access, a token ending, a webhook turned off. */
export function AccountNotices({ prefs }: { prefs: Switches }) {
  const t = useTranslations("settings.notifications");
  const save = useSaveSwitch();
  return (
    <KindBlock
      id="setting-account-notices"
      label={t("rows.notices")}
      description={t("rows.noticesDescription")}
      on={kindOn(prefs, "notices_enabled")}
      onChange={(v) => save("notices_enabled", v)}
    />
  );
}
