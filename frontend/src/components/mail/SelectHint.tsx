"use client";

import { useEffect } from "react";
import { CircleCheck, X } from "lucide-react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useUpdateDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";

/**
 * Keeps the hint's flag in the store in step with the user's settings
 * (PreferencesLoader): the server's `hint_select_seen` fills in the store,
 * and the store turning true (× on the hint, or a first selection) is saved.
 * A dismissal not saved yet is not undone by the settings it was made from.
 */
export function useSelectHintSync(saved: boolean | undefined) {
  const seenHere = useUiStore((s) => s.selectHintSeen);
  const { mutate } = useUpdateDisplayPreferences();
  useEffect(() => {
    if (saved === undefined) return;
    const ui = useUiStore.getState();
    if (saved || ui.selectHintSeen === null) ui.setSelectHintSeen(saved);
  }, [saved]);
  useEffect(() => {
    if (seenHere === true && saved === false) mutate({ hint_select_seen: true });
  }, [seenHere, saved, mutate]);
}

/**
 * The one-time phone hint that a tap on a row's circle selects it (issue
 * #166): whether it is still due (the settings are loaded and say not seen)
 * on this layout. The first selection on a phone, by any means, counts as
 * seen; PreferencesLoader saves that with the user's settings
 * (`hint_select_seen`), so it does not come back on another device.
 */
export function useSelectHintDue(): boolean {
  const isMobile = useIsMobile();
  const due = useUiStore((s) => s.selectHintSeen === false);
  const selecting = useUiStore((s) => s.selectedMessageUids.length > 0);
  useEffect(() => {
    if (isMobile && selecting && due) useUiStore.getState().setSelectHintSeen(true);
  }, [isMobile, selecting, due]);
  return isMobile && due;
}

/**
 * A slim line above the message rows on a phone: "Tap the circle to select",
 * or "… or press and hold …" when a long press selects. Shown once, while a
 * list with rows is shown and nothing is selected; × hides it for good, as
 * does the first selection. Never takes the focus.
 */
export function SelectHint({ show }: { show: boolean }) {
  const t = useTranslations("mailList");
  const due = useSelectHintDue();
  const longPress = useUiStore((s) => s.longPress);
  const selecting = useUiStore((s) => s.selectedMessageUids.length > 0);
  if (!show || !due || selecting) return null;

  const text = t(longPress === "select" ? "circleHintHold" : "circleHint");
  return (
    <div
      role="status"
      data-testid="select-hint"
      className="flex shrink-0 items-center gap-3 border-b border-border bg-muted/40 py-1.5 pr-2 pl-3 text-xs md:hidden"
    >
      {/* Right above the first row's circle (phone rows: px-3, a size-10 circle, gap-3),
          so the text lines up with the sender's name. */}
      <span className="flex w-10 shrink-0 justify-center" aria-hidden>
        <CircleCheck className="size-4 text-primary" />
      </span>
      <span className="min-w-0 flex-1">{text}</span>
      <button
        type="button"
        aria-label={t("circleHintHide")}
        title={t("circleHintHide")}
        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={() => useUiStore.getState().setSelectHintSeen(true)}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
