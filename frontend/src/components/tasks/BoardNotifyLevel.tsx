"use client";

import { Bell } from "lucide-react";
import { toast } from "sonner";
import { useBoardNotify, useSetBoardNotify, type BoardNotifyLevel } from "@/hooks/useTaskComments";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { selectClass } from "@/components/settings/SettingsUi";
import { openNotificationSettings } from "@/components/settings/notifications/openNotificationSettings";

/** The levels, as the chat's menu orders its own: everything, what concerns me, muted. */
const NOTIFY_LEVELS: { level: BoardNotifyLevel; label: "notifyOff" | "notifyMe" | "notifyAll"; hint: "notifyHintOff" | "notifyHint" | "notifyHintAll" }[] = [
  { level: "all", label: "notifyAll", hint: "notifyHintAll" },
  { level: "me", label: "notifyMe", hint: "notifyHint" },
  { level: "off", label: "notifyOff", hint: "notifyHintOff" },
];

/** What a level means ("When a card is assigned to you…"). */
export function useBoardLevelHint(): (level: BoardNotifyLevel) => string {
  const t = useTranslations("tasks.comments");
  return (level) => t((NOTIFY_LEVELS.find((l) => l.level === level) ?? NOTIFY_LEVELS[1]).hint);
}

/** A board's notification level: Everything, Only what concerns me, Muted. */
export function BoardNotifyLevelSelect({
  id,
  value,
  onChange,
  disabled,
  ariaLabel,
}: {
  id?: string;
  value: BoardNotifyLevel;
  onChange: (level: BoardNotifyLevel) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const t = useTranslations("tasks.comments");
  return (
    <select id={id} aria-label={ariaLabel} className={`${selectClass} shrink-0`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as BoardNotifyLevel)}>
      {NOTIFY_LEVELS.map((l) => (
        <option key={l.level} value={l.level}>
          {t(l.label)}
        </option>
      ))}
    </select>
  );
}

/**
 * A shared board's notification level for the user, in the board's people
 * dialog, with a way to all notification settings.
 */
export function BoardNotifyLevelPicker({ listId }: { listId: number }) {
  const t = useTranslations("tasks.comments");
  const tn = useTranslations("notifications");
  const hint = useBoardLevelHint();
  const { data: level } = useBoardNotify(listId, true);
  const set = useSetBoardNotify(listId);
  const shown = level ?? "me";
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm">
          <label htmlFor="board-notify-level" className="block">
            {t("notify")}
          </label>
          <span className="block text-xs text-muted-foreground">{hint(shown)}</span>
        </span>
        <BoardNotifyLevelSelect
          id="board-notify-level"
          value={shown}
          disabled={level === undefined || set.isPending}
          onChange={(l) => set.mutate(l, { onError: (err) => toast.error(errorMessage(err)) })}
        />
      </div>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => openNotificationSettings("setting-board-notifications")}
      >
        <Bell className="size-3" aria-hidden />
        {tn("settingsLink")}
      </button>
    </div>
  );
}
