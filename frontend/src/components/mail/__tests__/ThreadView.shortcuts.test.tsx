import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useUiStore } from "@/stores/useUiStore";
import { runShortcutHandler } from "@/lib/shortcuts/handlers";
import type { ThreadMessage } from "@/types/message";

const { updateFlags } = vi.hoisted(() => ({ updateFlags: vi.fn() }));
vi.mock("@/hooks/useMessages", () => ({ useUpdateFlags: () => ({ mutate: updateFlags }) }));
vi.mock("@/hooks/useMyAddresses", () => ({ useMyAddresses: () => new Set(["me@example.com"]) }));

import { ThreadView } from "../ThreadView";

const msg = (uid: number, date: string, flags: string, folder = "INBOX"): ThreadMessage => ({
  uid,
  folder_id: `id-${folder}` as ThreadMessage["folder_id"],
  folder_name: folder,
  message_id: `<${uid}@example.com>`,
  in_reply_to: uid === 1 ? null : "<1@example.com>",
  subject: "Plans",
  from_address: "alice@example.com",
  from_name: "Alice",
  to_addresses: "me@example.com",
  cc_addresses: "",
  date,
  flags,
  size: 100,
  has_attachments: false,
  snippet: "",
});

const thread = [
  msg(1, "2026-01-01T10:00:00Z", "\\Seen"),
  msg(2, "2026-01-02T10:00:00Z", "\\Seen"),
  msg(3, "2026-01-03T10:00:00Z", "\\Seen", "Sent"),
  msg(4, "2026-01-04T10:00:00Z", ""),
];

describe("ThreadView's keys (#156)", () => {
  const closeMessage = vi.fn();
  beforeEach(() => {
    updateFlags.mockClear();
    closeMessage.mockClear();
    localStorage.clear();
    useUiStore.setState({ closeMessage });
  });

  it("; shows the conversation's messages and : hides them", () => {
    renderWithIntl(<ThreadView thread={thread} currentUid={2} currentFolder="INBOX" />);
    const header = () => screen.getAllByRole("button")[0];
    act(() => {
      runShortcutHandler("thread", "collapseAll");
    });
    expect(header().getAttribute("aria-expanded")).toBe("false");
    act(() => {
      runShortcutHandler("thread", "expandAll");
    });
    expect(header().getAttribute("aria-expanded")).toBe("true");
  });

  it("_ marks the open message and the later ones unread, then goes back to the list", () => {
    renderWithIntl(<ThreadView thread={thread} currentUid={2} currentFolder="INBOX" />);
    act(() => {
      runShortcutHandler("thread", "markUnreadFrom");
    });
    expect(updateFlags.mock.calls.map(([v]) => v)).toEqual([
      { folder: "INBOX", uid: 2, flags: ["\\Seen"], add: false },
      { folder: "Sent", uid: 3, flags: ["\\Seen"], add: false },
    ]);
    expect(closeMessage).toHaveBeenCalled();
  });
});
