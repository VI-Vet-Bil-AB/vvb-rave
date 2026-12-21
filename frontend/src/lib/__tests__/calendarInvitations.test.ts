import { beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));

import { reportInvitations } from "../calendarInvitations";

describe("reportInvitations", () => {
  beforeEach(() => {
    toast.success.mockClear();
    toast.error.mockClear();
  });

  it("tells invitations and cancellations in the outbox", () => {
    reportInvitations({ status: "queued", guests: 2, method: "REQUEST", from: "alice@example.com", code: null });
    expect(toast.success).toHaveBeenCalledWith("Invitations to 2 guests are in the outbox.");
    reportInvitations({ status: "queued", guests: 1, method: "CANCEL", from: "alice@example.com", code: null });
    expect(toast.success).toHaveBeenLastCalledWith("Cancellations to 1 guest are in the outbox.");
  });

  it("shows why the guests were not emailed", () => {
    reportInvitations({ status: "refused", guests: 0, method: null, from: null, code: "CALENDAR_INVITES_LIMIT" });
    expect(toast.error).toHaveBeenCalledWith(
      "The guests were not emailed: The limit for invitation mail is reached for now (per hour or per day). Try again later.",
    );
    reportInvitations({ status: "refused", guests: 0, method: null, from: null, code: "CALENDAR_INVITES_NO_SENDER" });
    expect(toast.error.mock.lastCall?.[0]).toContain("None of your addresses organizes this meeting");
    reportInvitations({ status: "failed", guests: 0, method: null, from: null, code: null });
    expect(toast.error).toHaveBeenCalledTimes(3);
  });

  it("says nothing when the user chose not to send or nothing was due", () => {
    reportInvitations({ status: "skipped", guests: 0, method: null, from: null, code: null });
    reportInvitations({ status: "none", guests: 0, method: null, from: null, code: null });
    reportInvitations(undefined);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
