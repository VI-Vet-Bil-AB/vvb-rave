"use client";

import { useCallback, useRef } from "react";
import { useLongPress } from "@/hooks/useLongPress";

export type MenuPoint = { x: number; y: number };

/** Where a menu opened from the keyboard goes: under the row's start. */
export function rowMenuPoint(el: HTMLElement): MenuPoint {
  const r = el.getBoundingClientRect();
  return { x: r.left + 24, y: r.bottom };
}

/** The context-menu key, or Shift+F10. */
export function isMenuKey(e: { key: string; shiftKey: boolean }): boolean {
  return e.key === "ContextMenu" || (e.shiftKey && e.key === "F10");
}

/**
 * Opens a list row's action menu: a long press with a finger or pen (not a
 * mouse, whose press starts a drag), a right-click, or the context-menu key
 * or Shift+F10 on the focused row. A long press is called off when the
 * finger moves (a scroll or a swipe) or lifts first, and the click that may
 * follow it does not open the row (`swallowClick`). Phones that also send a
 * contextmenu event for the long press open the menu once.
 *
 * With `hold` (Settings → Mobile → Press and hold: Select, issue #166) the
 * long press calls it instead, with a short vibration where the device has
 * one; right-click and the menu keys still open the menu.
 */
export function useRowMenuTrigger(
  open: ((at: MenuPoint, row: HTMLElement) => void) | undefined,
  hold?: (row: HTMLElement) => void,
) {
  const row = useRef<HTMLElement | null>(null);
  // A finger is down (a long press may be coming).
  const touching = useRef(false);
  // This press opened the menu (by our timer or the phone's contextmenu): until the next press.
  const pressOpened = useRef(false);
  // The click that may follow that press is not a tap on the row.
  const swallowNext = useRef(false);
  // A long press: select (with `hold`) or open the menu.
  const pressed = useCallback(
    (at: MenuPoint, el: HTMLElement) => {
      if (hold) {
        navigator.vibrate?.(10);
        hold(el);
      } else open?.(at, el);
    },
    [open, hold],
  );
  const { handlers } = useLongPress((e) => {
    touching.current = false;
    pressOpened.current = true;
    swallowNext.current = true;
    if (row.current) pressed({ x: e.clientX, y: e.clientY }, row.current);
  });

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      pressOpened.current = false;
      swallowNext.current = false;
      if (e.pointerType === "mouse") return;
      row.current = e.currentTarget;
      touching.current = true;
      handlers.onPointerDown(e);
    },
    [handlers],
  );
  const onPointerUp = useCallback(() => {
    touching.current = false;
    handlers.onPointerUp();
  }, [handlers]);
  const onPointerCancel = useCallback(() => {
    touching.current = false;
    handlers.onPointerCancel();
  }, [handlers]);

  const onContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!open && !hold) return;
      e.preventDefault();
      // The long press already opened it (iOS sends no contextmenu; Android may, after).
      if (pressOpened.current) return;
      const el = e.currentTarget;
      // From the keyboard a browser may give no position: open it at the row.
      const at = e.clientX === 0 && e.clientY === 0 ? rowMenuPoint(el) : { x: e.clientX, y: e.clientY };
      if (touching.current) {
        // Android's own long press came first: this is it.
        handlers.onPointerCancel();
        touching.current = false;
        pressOpened.current = true;
        swallowNext.current = true;
        pressed(at, el);
        return;
      }
      open?.(at, el);
    },
    [open, hold, pressed, handlers],
  );

  /** Handles the menu keys; true when it did (the row's own keys are then skipped). */
  const onMenuKey = useCallback(
    (e: React.KeyboardEvent<HTMLElement>): boolean => {
      if (!open || !isMenuKey(e)) return false;
      e.preventDefault();
      open(rowMenuPoint(e.currentTarget), e.currentTarget);
      return true;
    },
    [open],
  );

  /** A long press just opened the menu: true once, for the click that follows it. */
  const swallowClick = useCallback(() => {
    if (!swallowNext.current) return false;
    swallowNext.current = false;
    return true;
  }, []);

  const props = open || hold
    ? {
        onContextMenu,
        onPointerDown,
        onPointerMove: handlers.onPointerMove,
        onPointerUp,
        onPointerCancel,
      }
    : {};

  return { props, onMenuKey, swallowClick };
}
