"use client";

import { useCallback, type KeyboardEvent } from "react";
import { eventMatchesAny } from "@/lib/shortcuts/engine";
import { resolveBindings } from "@/lib/shortcuts/presets";
import { useUiStore } from "@/stores/useUiStore";

/**
 * The compose window's own keys, for its onKeyDown: Send is the key of the
 * shortcut set (Ctrl/⌘+Enter in all of them; none when shortcuts are off),
 * and Ctrl/⌘+S saves the draft.
 */
export function useComposeKeys({ onSend, onSave }: { onSend: () => void; onSave: () => void }) {
  return useCallback(
    (e: KeyboardEvent) => {
      if (eventMatchesAny(resolveBindings(useUiStore.getState().shortcutPreset).send, e.nativeEvent)) {
        e.preventDefault();
        onSend();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        onSave();
      }
    },
    [onSend, onSave],
  );
}
