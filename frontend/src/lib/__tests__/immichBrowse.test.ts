import { describe, expect, it } from "vitest";
import {
  dayToSeconds,
  groupByMonth,
  immichAssetParams,
  immichTimelineParams,
  jumpTo,
  jumpedMonth,
  monthCountsExact,
  monthOf,
  monthSpan,
  monthsByYear,
  secondsToDay,
} from "@/lib/immichBrowse";
import { immichAsset } from "@/test/filesServer";

const P1 = "5b1e6a3c-2f4d-4e8a-9b7c-1a2b3c4d5e6f";
const P2 = "6c2f7b4d-3a5e-4f9b-8c8d-2b3c4d5e6f70";
/** Seconds of a local time. */
const at = (y: number, m: number, d = 1, h = 0) => new Date(y, m - 1, d, h).getTime() / 1000;

describe("the Immich request", () => {
  it("puts every filter into one query", () => {
    const p = immichAssetParams({ q: "  beach  ", album: "a1", type: "image", people: [P1, P2, P1], after: 100.7, before: 2000 }, 60, "p:2");
    expect(Object.fromEntries(p)).toEqual({ limit: "60", q: "beach", album: "a1", type: "image", people: `${P1},${P2}`, after: "100", before: "2000", next: "p:2" });
  });

  it("leaves out what is not set, and keeps at most ten people", () => {
    expect(immichAssetParams({ q: " ", people: [] }, 100).toString()).toBe("limit=100");
    const many = Array.from({ length: 12 }, (_, i) => `id${i}`);
    expect(immichAssetParams({ people: many }, 10).get("people")?.split(",")).toHaveLength(10);
    expect(immichAssetParams({ after: 0 }, 10).get("after")).toBe("0");
  });

  it("asks for the months of one album and one person only", () => {
    expect(immichTimelineParams({ album: "a1", people: [P1] }).toString()).toBe(`album=a1&person=${P1}`);
    expect(immichTimelineParams({ people: [P1, P2] }).toString()).toBe("");
    expect(monthCountsExact({ people: [P1] })).toBe(true);
    expect(monthCountsExact({ people: [P1, P2] })).toBe(false);
    expect(monthCountsExact({ q: "cat" })).toBe(false);
    expect(monthCountsExact({ type: "video" })).toBe(false);
  });
});

describe("months", () => {
  it("groups photos under their month, in the order listed", () => {
    const items = [
      immichAsset({ id: "a", filename: "a.jpg", date: at(2024, 5, 30) }),
      immichAsset({ id: "b", filename: "b.jpg", date: at(2024, 5, 1) }),
      immichAsset({ id: "c", filename: "c.jpg", date: at(2024, 4, 30, 23) }),
      immichAsset({ id: "d", filename: "d.jpg", date: at(2019, 12, 31) }),
    ];
    const groups = groupByMonth(items);
    expect(groups.map((g) => [g.month, g.items.map((a) => a.id)])).toEqual([
      ["2024-05", ["a", "b"]],
      ["2024-04", ["c"]],
      ["2019-12", ["d"]],
    ]);
    // Smart search lists by likeness: one group, no month.
    expect(groupByMonth(items, false)).toEqual([{ month: "", items }]);
    expect(groupByMonth([], false)).toEqual([]);
    expect(monthOf(at(2024, 1, 1))).toBe("2024-01");
  });

  it("lists the months to jump to by year, newest first", () => {
    const years = monthsByYear([
      { month: "2023-02", count: 1 },
      { month: "2024-11", count: 5 },
      { month: "2024-03", count: 2 },
    ]);
    expect(years.map((y) => [y.year, y.months.map((m) => m.month)])).toEqual([
      ["2024", ["2024-11", "2024-03"]],
      ["2023", ["2023-02"]],
    ]);
  });

  it("jumps to a month: photos from its end back in time", () => {
    expect(monthSpan("2024-12")).toEqual({ after: at(2024, 12, 1), before: at(2025, 1, 1) });
    const f = jumpTo({ q: "cat", people: [P1] }, "2024-12");
    expect(f).toEqual({ q: "cat", people: [P1], before: at(2025, 1, 1), after: undefined });
    expect(jumpedMonth(f)).toBe("2024-12");
    // An earlier start is kept; one after the month would hide it, so it goes.
    expect(jumpTo({ after: at(2020, 1, 1) }, "2024-12").after).toBe(at(2020, 1, 1));
    expect(jumpTo({ after: at(2025, 3, 1) }, "2024-12").after).toBeUndefined();
    // A `to` date that is not a month's end is not a jump.
    expect(jumpedMonth({ before: at(2024, 5, 3) })).toBe("");
    expect(jumpedMonth({})).toBe("");
  });

  it("turns date fields into the time span and back", () => {
    expect(dayToSeconds("2024-05-03", false)).toBe(at(2024, 5, 3));
    expect(dayToSeconds("2024-05-03", true)).toBe(at(2024, 5, 4));
    expect(dayToSeconds("2024-12-31", true)).toBe(at(2025, 1, 1));
    expect(dayToSeconds("", false)).toBeUndefined();
    expect(dayToSeconds("May 3", false)).toBeUndefined();
    expect(secondsToDay(at(2024, 5, 3), false)).toBe("2024-05-03");
    expect(secondsToDay(at(2024, 5, 4), true)).toBe("2024-05-03");
    expect(secondsToDay(undefined, true)).toBe("");
  });
});
