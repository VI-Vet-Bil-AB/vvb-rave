import { describe, expect, it } from "vitest";
import { isMutedForAWhile, isQuietNow } from "../doNotDisturb";

const at = (h: number, m = 0) => new Date(2026, 11, 22, h, m);
const night = { on: true, start: "22:00", end: "07:00" };

describe("Do not disturb in this browser", () => {
  it("holds overnight and same-day windows, and an empty one never", () => {
    expect([at(22), at(23, 59), at(0), at(6, 59)].every((d) => isQuietNow(night, d))).toBe(true);
    expect([at(7), at(12), at(21, 59)].some((d) => isQuietNow(night, d))).toBe(false);
    const day = { on: true, start: "09:00", end: "17:00" };
    expect(isQuietNow(day, at(9)) && !isQuietNow(day, at(17))).toBe(true);
    expect(isQuietNow({ on: true, start: "08:00", end: "08:00" }, at(8))).toBe(false);
    expect(isQuietNow({ ...night, on: false }, at(23))).toBe(false);
  });

  it("holds while everything is muted for a while, with the window off too", () => {
    const now = at(12);
    const muted = { ...night, on: false, until: now.getTime() + 60_000 };
    expect(isMutedForAWhile(muted, now) && isQuietNow(muted, now)).toBe(true);
    const ended = { ...muted, until: now.getTime() };
    expect(isMutedForAWhile(ended, now) || isQuietNow(ended, now)).toBe(false);
  });
});
