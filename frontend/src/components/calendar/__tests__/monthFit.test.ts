import { describe, expect, it } from "vitest";
import { compactRowsThatFit, fitMonthDay } from "../monthFit";

// Day cells on phones: about 82 px tall in Safari on a 390 × 844 screen with
// its bars, about 117 px in Chrome on a 412 × 915 one.
const SMALL_PHONE = 82;
const PHONE = 117;

describe("compact rows that fit", () => {
  it("counts 12 px rows a pixel apart below the date", () => {
    expect(compactRowsThatFit(SMALL_PHONE)).toBe(4);
    expect(compactRowsThatFit(PHONE)).toBe(6);
    expect(compactRowsThatFit(160)).toBe(10);
  });

  it("keeps at least one row in a tiny cell", () => {
    expect(compactRowsThatFit(20)).toBe(1);
  });
});

describe("events per day in the month view", () => {
  it("comfortable shows a fixed count whatever the cell's height", () => {
    for (const cellHeight of [0, SMALL_PHONE, PHONE]) {
      expect(fitMonthDay(0, 6, { density: "comfortable", isMobile: true, cellHeight })).toEqual({ tasks: 0, events: 2 });
      expect(fitMonthDay(0, 6, { density: "comfortable", isMobile: false, cellHeight })).toEqual({ tasks: 0, events: 3 });
    }
  });

  it("compact fits at least three events and the +N more line on a phone", () => {
    expect(fitMonthDay(0, 6, { density: "compact", isMobile: true, cellHeight: SMALL_PHONE })).toEqual({ tasks: 0, events: 3 });
    expect(fitMonthDay(0, 9, { density: "compact", isMobile: true, cellHeight: PHONE })).toEqual({ tasks: 0, events: 5 });
    expect(fitMonthDay(0, 6, { density: "compact", isMobile: true, cellHeight: PHONE })).toEqual({ tasks: 0, events: 6 });
  });

  it("compact shows every event that fits without a +N more line", () => {
    expect(fitMonthDay(0, 4, { density: "compact", isMobile: true, cellHeight: SMALL_PHONE })).toEqual({ tasks: 0, events: 4 });
    expect(fitMonthDay(2, 2, { density: "compact", isMobile: true, cellHeight: SMALL_PHONE })).toEqual({ tasks: 2, events: 2 });
  });

  it("compact shares the rows between tasks and events, a line for each +N more", () => {
    // 6 rows: 2 tasks, 3 events and the events' +N more.
    expect(fitMonthDay(2, 5, { density: "compact", isMobile: true, cellHeight: PHONE })).toEqual({ tasks: 2, events: 3 });
    // 6 rows: 2 tasks and +N more, 2 events and +N more.
    expect(fitMonthDay(4, 5, { density: "compact", isMobile: true, cellHeight: PHONE })).toEqual({ tasks: 2, events: 2 });
    // Only tasks: all rows but the +N more line.
    expect(fitMonthDay(9, 0, { density: "compact", isMobile: true, cellHeight: PHONE })).toEqual({ tasks: 5, events: 0 });
  });

  it("compact before the cell is measured shows one more event than comfortable", () => {
    expect(fitMonthDay(0, 6, { density: "compact", isMobile: true, cellHeight: 0 })).toEqual({ tasks: 0, events: 3 });
    expect(fitMonthDay(0, 6, { density: "compact", isMobile: false, cellHeight: 0 })).toEqual({ tasks: 0, events: 4 });
  });
});
