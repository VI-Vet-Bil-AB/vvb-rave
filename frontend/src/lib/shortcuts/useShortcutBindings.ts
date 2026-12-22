"use client";

import { useMemo } from "react";
import { useUiStore } from "@/stores/useUiStore";
import { bindingText, isMacPlatform } from "./engine";
import { resolveBindings, withoutAdvanced, type ShortcutAction, type ShortcutBindings } from "./presets";

/**
 * The keys in use now: the chosen set with the user's own keys on top (and
 * without Gmail's advanced ones when they are turned off in the ? list). Read
 * when a key is pressed (outside React); everything that handles or shows a
 * shortcut goes through this or the hook below, so they always agree.
 */
export function currentShortcutBindings(): ShortcutBindings {
  const { shortcutPreset, shortcutOverrides, shortcutAdvanced } = useUiStore.getState();
  const all = resolveBindings(shortcutPreset, shortcutOverrides[shortcutPreset]);
  return shortcutAdvanced !== false || shortcutPreset !== "gmail" ? all : withoutAdvanced(all);
}

/** The keys in use now (see currentShortcutBindings), following changes. */
export function useShortcutBindings(): ShortcutBindings {
  const preset = useUiStore((s) => s.shortcutPreset);
  const overrides = useUiStore((s) => s.shortcutOverrides[s.shortcutPreset]);
  const advanced = useUiStore((s) => s.shortcutAdvanced);
  return useMemo(() => {
    const all = resolveBindings(preset, overrides);
    return advanced !== false || preset !== "gmail" ? all : withoutAdvanced(all);
  }, [preset, overrides, advanced]);
}

/** The first key of an action as plain text for a tooltip ("B", "Ctrl+Enter"), or null when it has none. */
export function shortcutHint(bindings: ShortcutBindings, action: ShortcutAction, mac = isMacPlatform()): string | null {
  const first = bindings[action]?.[0];
  if (!first) return null;
  return bindingText(first, mac);
}
