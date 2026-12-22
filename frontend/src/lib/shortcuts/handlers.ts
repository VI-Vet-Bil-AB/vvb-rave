"use client";

import { useEffect, useRef } from "react";
import type { ShortcutAction } from "./presets";
import type { MessageSelectionKey } from "@/lib/messageSelection";

/**
 * Shortcut actions that components on screen carry out with their own code, so
 * a key does exactly what the button does (reply with an existing reply draft,
 * the move menu, Undo toasts): the reading pane's action bar ("reader"), the
 * bar for selected messages ("bulk"), the conversation list ("thread"), the
 * open message's ⋯ menu ("more") and the Notes view's tabs ("notes").
 */
export type ShortcutScope = "reader" | "bulk" | "thread" | "notes" | "more";

/** A handler; returning false means it did nothing (the key then keeps its usual meaning). */
type Handlers = Partial<Record<ShortcutAction, () => unknown>>;

const registry: Record<ShortcutScope, { current: Handlers } | null> = { reader: null, bulk: null, thread: null, notes: null, more: null };

/** Offer these handlers while the component is mounted (the latest render's handlers are used). */
export function useShortcutHandlers(scope: ShortcutScope, handlers: Handlers): void {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
    // A key waiting for this render's handlers (runShortcutHandlerAfterRender).
    const waiting = queued;
    if (waiting && waiting.scope === scope && registry[scope] === ref) {
      queued = null;
      if (Date.now() <= waiting.until) ref.current[waiting.action]?.();
    }
  });
  useEffect(() => {
    registry[scope] = ref;
    // A key pressed just before this component came on screen (runShortcutHandlerSoon).
    const waiting = queued;
    if (waiting && waiting.scope === scope) {
      queued = null;
      if (Date.now() <= waiting.until) ref.current[waiting.action]?.();
    }
    return () => {
      if (registry[scope] === ref) registry[scope] = null;
    };
  }, [scope]);
}

/** Run a component's handler for this action; false when no component on screen offers it. */
export function runShortcutHandler(scope: ShortcutScope, action: ShortcutAction): boolean {
  const fn = registry[scope]?.current[action];
  if (!fn) return false;
  return fn() !== false;
}

/** An action waiting for its component (see runShortcutHandlerSoon). */
let queued: { scope: ShortcutScope; action: ShortcutAction; until: number } | null = null;

/**
 * Run a component's handler for this action, now or, when the component is
 * not on screen yet, as soon as it is (within `waitMs`): a key that first
 * selects the list's cursor row and then acts through the selection bar,
 * which appears with the selection.
 */
export function runShortcutHandlerSoon(scope: ShortcutScope, action: ShortcutAction, waitMs = 1000): void {
  if (runShortcutHandler(scope, action)) return;
  queued = { scope, action, until: Date.now() + waitMs };
}

/**
 * Run a component's handler for this action once the component has rendered
 * again (within `waitMs`): the handler on screen now was made for what the
 * component showed before, such as the selection bar's handlers for the
 * previous selection when a key has just selected another row.
 */
export function runShortcutHandlerAfterRender(scope: ShortcutScope, action: ShortcutAction, waitMs = 1000): void {
  queued = { scope, action, until: Date.now() + waitMs };
}

// ----- The row selected for a key -----

let implicitKey: MessageSelectionKey | null = null;

/**
 * The list's cursor row was selected only so a key could act on it (Gmail's
 * actions take the cursor's conversation when nothing is selected). When the
 * key's menu is closed without picking anything, the selection goes again
 * (releaseImplicitSelection).
 */
export function noteImplicitSelection(key: MessageSelectionKey | null): void {
  implicitKey = key;
}

/** The row selected for a key, once: null when there is none (any longer). */
export function takeImplicitSelection(): MessageSelectionKey | null {
  const key = implicitKey;
  implicitKey = null;
  return key;
}

// ----- The selection a key made for the list's cursor -----

let cursorSelection: readonly MessageSelectionKey[] | null = null;

/**
 * The list's cursor row was selected only so a key could act on it (e, #,
 * Shift+I without a selection). While that action runs the row stays
 * selected; the next key (# # quickly, the cursor on the next row by then)
 * is for the cursor's row again, not for that selection. `selection` is the
 * very list handed to the store, so a selection the user makes is never
 * taken for it.
 */
export function noteCursorSelection(selection: readonly MessageSelectionKey[] | null): void {
  cursorSelection = selection;
}

/** Whether this selection is the one noted by noteCursorSelection. */
export function isCursorSelection(selection: readonly MessageSelectionKey[]): boolean {
  return cursorSelection !== null && selection === cursorSelection;
}

// ----- One message of a conversation -----

let singleSelection: readonly MessageSelectionKey[] | null = null;

/**
 * The list's cursor was on one message of an expanded conversation (a line
 * under its row) when a key selected it: the selection bar acts on that
 * message alone, not on its whole conversation as for a conversation's row.
 * `selection` is the very list handed to the store, so any other selection
 * made later (even of the same row) is not taken for it.
 */
export function noteSingleMessageSelection(selection: readonly MessageSelectionKey[] | null): void {
  singleSelection = selection;
}

/** Whether this selection is the one noted by noteSingleMessageSelection. */
export function isSingleMessageSelection(selection: readonly MessageSelectionKey[]): boolean {
  return singleSelection !== null && selection === singleSelection;
}

// ----- The last Undo offered -----

let lastUndo: { run: () => void; until: number } | null = null;

/**
 * Remember the Undo of the toast just shown, for the undo shortcut (Gmail's z).
 * It lapses when the toast would have closed.
 */
export function rememberUndo(run: () => void, durationMs = 5000): void {
  lastUndo = { run, until: Date.now() + durationMs };
}

/** Undo the last action that offered Undo, once. False when there is none (or it lapsed). */
export function runLastUndo(): boolean {
  const u = lastUndo;
  lastUndo = null;
  if (!u || Date.now() > u.until) return false;
  u.run();
  return true;
}
