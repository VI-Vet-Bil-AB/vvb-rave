import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageHeader, ThreadMessage } from "@/types/message";

const m = vi.hoisted(() => ({ prefs: { swipe_right: "read", swipe_left: "menu" } }));

vi.mock("@/hooks/useSenderImage", () => ({ useSenderImage: () => undefined }));
vi.mock("@/hooks/useMessages", () => ({
  useUpdateFlags: () => ({ mutate: vi.fn() }),
  usePrefetchMessage: () => vi.fn(),
  useMoveMessage: () => ({ mutateAsync: vi.fn() }),
  useDeleteMessage: () => ({ mutate: vi.fn() }),
  ensureMessage: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/hooks/useFolders", () => ({ useFolders: () => ({ data: { folders: [] } }) }));
vi.mock("@/hooks/useSpamReport", () => ({
  useReportSpam: () => ({ mutate: vi.fn() }),
  useReportHam: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/useSnooze", () => ({ useSnoozedFolder: () => "Snoozed" }));
vi.mock("@/hooks/useDisplayPreferences", () => ({ useDisplayPreferences: () => ({ data: m.prefs }) }));
vi.mock("@/components/mail/SnoozeMenu", () => ({ useSnoozeWithUndo: () => vi.fn() }));

import { MessageListItem } from "../MessageListItem";
import { ConversationSubRow } from "../ConversationSubRow";
import { SwipeableRow } from "../SwipeableRow";
import { useRowSwipe } from "@/hooks/useSwipeActions";

const message = {
  uid: 7,
  folder_id: "f",
  folder_name: "INBOX",
  subject: "Hello",
  from_address: "news@shop.example",
  from_name: "Shop",
  to_addresses: "",
  date: "2026-12-01T10:00:00Z",
  flags: "",
  size: 1,
  has_attachments: false,
  snippet: "",
  reaction: null,
  tags: [],
  thread_count: 1,
  unread_count: 1,
  fetched_from: null,
} as unknown as MessageHeader;

function row(props: Partial<React.ComponentProps<typeof MessageListItem>> = {}) {
  const onOpenMenu = vi.fn();
  const onClick = vi.fn();
  const { unmount } = render(
    <MessageListItem
      message={message}
      isSelected={false}
      density="comfortable"
      onClick={onClick}
      bulkSelectMode={false}
      isBulkSelected={false}
      onBulkToggle={vi.fn()}
      effectiveAnimationMode="off"
      onOpenMenu={onOpenMenu}
      {...props}
    />,
  );
  return { el: screen.getByRole("row"), onOpenMenu, onClick, unmount };
}

const pointer = (el: Element, type: string, x: number, y: number, pointerType = "touch") =>
  fireEvent(el, Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), { pointerType }));

describe("opening a row's menu", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("right-click opens it at the pointer, in every layout", () => {
    for (const layout of [{ density: "comfortable" as const }, { density: "compact" as const }, { mobile: true }]) {
      const { el, onOpenMenu, unmount } = row(layout);
      fireEvent.contextMenu(el, { clientX: 30, clientY: 40 });
      expect(onOpenMenu).toHaveBeenCalledWith(message, { x: 30, y: 40 }, el);
      unmount();
    }
  });

  it("Shift+F10 or the context-menu key opens it at the row; Enter still opens the message", () => {
    const { el, onOpenMenu, onClick } = row();
    expect(el.getAttribute("aria-keyshortcuts")).toBe("Shift+F10");
    fireEvent.keyDown(el, { key: "F10", shiftKey: true });
    fireEvent.keyDown(el, { key: "ContextMenu" });
    expect(onOpenMenu).toHaveBeenCalledTimes(2);
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.keyDown(el, { key: "Enter" });
    expect(onClick).toHaveBeenCalled();
  });

  it("a long press with a finger opens it, and the tap that follows does not open the message", () => {
    const { el, onOpenMenu, onClick } = row({ mobile: true });
    pointer(el, "pointerdown", 100, 50);
    act(() => vi.advanceTimersByTime(500));
    expect(onOpenMenu).toHaveBeenCalledWith(message, { x: 100, y: 50 }, el);
    // Android's contextmenu for the same press does not open it again.
    fireEvent.contextMenu(el, { clientX: 100, clientY: 50 });
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    pointer(el, "pointerup", 100, 50);
    fireEvent.click(el);
    expect(onClick).not.toHaveBeenCalled();
    // The next tap opens the message again.
    pointer(el, "pointerdown", 100, 50);
    pointer(el, "pointerup", 100, 50);
    fireEvent.click(el);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("scrolling or swiping (the finger moving) is not a long press", () => {
    const { el, onOpenMenu } = row({ mobile: true });
    pointer(el, "pointerdown", 100, 50);
    pointer(el, "pointermove", 100, 62);
    act(() => vi.advanceTimersByTime(800));
    pointer(el, "pointerdown", 100, 50);
    fireEvent(el, new Event("pointercancel", { bubbles: true }));
    act(() => vi.advanceTimersByTime(800));
    expect(onOpenMenu).not.toHaveBeenCalled();
  });

  it("when the phone's contextmenu comes before the timer, it opens once and the tap is swallowed", () => {
    const { el, onOpenMenu, onClick } = row({ mobile: true });
    pointer(el, "pointerdown", 100, 50);
    act(() => vi.advanceTimersByTime(300));
    fireEvent.contextMenu(el, { clientX: 100, clientY: 50 });
    act(() => vi.advanceTimersByTime(500));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    fireEvent.click(el);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("a mouse held down is not a long press (it drags the row)", () => {
    const { el, onOpenMenu } = row();
    pointer(el, "pointerdown", 100, 50, "mouse");
    act(() => vi.advanceTimersByTime(800));
    expect(onOpenMenu).not.toHaveBeenCalled();
  });

  it("a row without a menu keeps the browser's own context menu", () => {
    const { el } = row({ onOpenMenu: undefined });
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });

  it("a line of an expanded conversation opens it for its own message", () => {
    const line = { ...message, message_id: null, in_reply_to: null, cc_addresses: "" } as unknown as ThreadMessage;
    const onOpenMenu = vi.fn();
    const onOpen = vi.fn();
    render(
      <ConversationSubRow
        message={line}
        activeFolder="INBOX"
        isSelected={false}
        isCursor={false}
        density="comfortable"
        mobile
        onOpen={onOpen}
        onOpenMenu={onOpenMenu}
      />,
    );
    const el = screen.getByTestId("conversation-sub-row");
    pointer(el, "pointerdown", 10, 10);
    act(() => vi.advanceTimersByTime(500));
    expect(onOpenMenu).toHaveBeenCalledWith(line, { x: 10, y: 10 }, el);
    fireEvent.click(el);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("press and hold set to Select (#166)", () => {
  const vibrate = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vibrate.mockClear();
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
  });
  afterEach(() => vi.useRealTimers());

  it("a long press selects the row with a short vibration instead of opening the menu, and the tap after it does not open it", () => {
    const onHold = vi.fn();
    const { el, onOpenMenu, onClick } = row({ mobile: true, onHold });
    pointer(el, "pointerdown", 100, 50);
    act(() => vi.advanceTimersByTime(500));
    expect(onHold).toHaveBeenCalledWith(message);
    expect(vibrate).toHaveBeenCalledWith(10);
    expect(onOpenMenu).not.toHaveBeenCalled();
    // Android's contextmenu for the same press neither selects again nor opens the menu.
    fireEvent.contextMenu(el, { clientX: 100, clientY: 50 });
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onOpenMenu).not.toHaveBeenCalled();
    pointer(el, "pointerup", 100, 50);
    fireEvent.click(el);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("when the phone's contextmenu comes first, it selects once", () => {
    const onHold = vi.fn();
    const { el, onOpenMenu } = row({ mobile: true, onHold });
    pointer(el, "pointerdown", 100, 50);
    act(() => vi.advanceTimersByTime(300));
    fireEvent.contextMenu(el, { clientX: 100, clientY: 50 });
    act(() => vi.advanceTimersByTime(500));
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onOpenMenu).not.toHaveBeenCalled();
  });

  it("right-click and Shift+F10 still open the menu", () => {
    const onHold = vi.fn();
    const { el, onOpenMenu } = row({ onHold });
    fireEvent.contextMenu(el, { clientX: 30, clientY: 40 });
    fireEvent.keyDown(el, { key: "F10", shiftKey: true });
    expect(onOpenMenu).toHaveBeenCalledTimes(2);
    expect(onHold).not.toHaveBeenCalled();
  });

  it("without it (the default, Menu) a long press opens the menu", () => {
    const { el, onOpenMenu } = row({ mobile: true });
    pointer(el, "pointerdown", 100, 50);
    act(() => vi.advanceTimersByTime(500));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("a row swipes, but not while messages are selected", () => {
    vi.useRealTimers();
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    Object.defineProperty(window, "innerWidth", { value: 400, configurable: true });
    const onAction = vi.fn();
    const swipe = { right: "read", left: "read", folders: {}, reducedMotion: true, onAction } as unknown as React.ComponentProps<typeof MessageListItem>["swipe"];
    const swipeLeft = () => {
      const el = screen.getByRole("row");
      const touch = (type: string, x?: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, "touches", { value: x === undefined ? [] : [{ clientX: x, clientY: 100 }] });
        act(() => {
          el.dispatchEvent(e);
        });
      };
      touch("touchstart", 300);
      touch("touchmove", 285);
      touch("touchmove", 100);
      touch("touchend");
    };
    const first = row({ mobile: true, swipe, onHold: vi.fn() });
    swipeLeft();
    expect(onAction).toHaveBeenCalledTimes(1);
    first.unmount();
    row({ mobile: true, swipe, bulkSelectMode: true, onHold: vi.fn() });
    swipeLeft();
    expect(onAction).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});

describe("the Menu swipe", () => {
  it("shows More actions under the row and opens the menu for it", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    Object.defineProperty(window, "innerWidth", { value: 400, configurable: true });
    const onAction = vi.fn();
    render(
      <SwipeableRow right="none" left="menu" unread={false} flagged={false} reducedMotion onAction={onAction}>
        <div data-testid="r">Row</div>
      </SwipeableRow>,
    );
    const el = screen.getByTestId("r");
    const touch = (type: string, x?: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "touches", { value: x === undefined ? [] : [{ clientX: x, clientY: 100 }] });
      act(() => {
        el.dispatchEvent(e);
      });
    };
    touch("touchstart", 300);
    touch("touchmove", 285);
    touch("touchmove", 100);
    expect(screen.getByTestId("swipe-background").textContent).toBe("More actions");
    touch("touchend");
    expect(onAction).toHaveBeenCalledWith("menu");
    vi.restoreAllMocks();
  });

  it("useRowSwipe hands a Menu swipe to the list's menu", async () => {
    const onMenu = vi.fn();
    const { result } = renderHook(() => useRowSwipe(true, true, onMenu));
    expect(result.current.swipe?.left).toBe("menu");
    await act(async () => {
      await result.current.swipe?.onAction("menu", message);
    });
    expect(onMenu).toHaveBeenCalledWith(message);
  });
});
