import { beforeEach, describe, expect, it, vi } from "vitest";

const load = async () => (await import("../useCalendarStore")).useCalendarStore;

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("month view density", () => {
  it("is comfortable until chosen", async () => {
    expect((await load()).getState().monthDensity).toBe("comfortable");
  });

  it("remembers compact on this device", async () => {
    (await load()).getState().setMonthDensity("compact");
    expect(localStorage.getItem("rav-calendar-month-density")).toBe("compact");
    vi.resetModules();
    expect((await load()).getState().monthDensity).toBe("compact");
  });

  it("ignores a stored value it doesn't know", async () => {
    localStorage.setItem("rav-calendar-month-density", "tiny");
    expect((await load()).getState().monthDensity).toBe("comfortable");
  });
});
