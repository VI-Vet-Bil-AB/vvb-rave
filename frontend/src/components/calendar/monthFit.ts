import type { MonthDensity } from "@/stores/useCalendarStore";

/**
 * Sizes (CSS px) of a month view day cell in compact density; they follow the
 * classes in MonthView (`p-0.5`, the `size-6` date, `leading-3` rows with
 * `space-y-px`). Keep the two in step.
 */
export const COMPACT_MONTH = {
  /** Top and bottom padding (p-0.5) plus the bottom border. */
  cellChrome: 2 + 2 + 1,
  /** The date button (size-6): it stays a full tap target. */
  dayLabel: 24,
  /** One event, task or "+N more" row (leading-3, no vertical padding). */
  row: 12,
  /** Space between rows (space-y-px). */
  gap: 1,
} as const;

/**
 * How many rows (events, tasks and "+N more" lines together) fit in a compact
 * day cell `cellHeight` px tall; at least one.
 */
export function compactRowsThatFit(cellHeight: number): number {
  const { cellChrome, dayLabel, row, gap } = COMPACT_MONTH;
  const room = cellHeight - cellChrome - dayLabel;
  return Math.max(1, Math.floor((room + gap) / (row + gap)));
}

/** What a day cell shows: so many tasks and events, the rest behind "+N more". */
export type DayFit = { tasks: number; events: number };

/**
 * Tasks and events shown on a month view day.
 *
 * Comfortable keeps the fixed count of each (two on phones so six weeks fit,
 * three on wider screens). Compact fills the cell's measured height: tasks
 * first (at most half the rows when there are events too), then events, with a
 * row kept for each "+N more" line that's needed. Before the cell has been
 * measured (height 0) compact shows one more event than comfortable does.
 */
export function fitMonthDay(
  taskCount: number,
  eventCount: number,
  opts: { density: MonthDensity; isMobile: boolean; cellHeight: number },
): DayFit {
  const fixed = opts.isMobile ? 2 : 3;
  if (opts.density !== "compact") {
    return { tasks: Math.min(taskCount, fixed), events: Math.min(eventCount, fixed) };
  }
  // Unmeasured: the fixed count, one more, and a line for "+N more".
  const rows = opts.cellHeight > 0 ? compactRowsThatFit(opts.cellHeight) : fixed + 2;
  if (taskCount + eventCount <= rows) return { tasks: taskCount, events: eventCount };

  const taskRoom = eventCount > 0 ? Math.floor((rows - 1) / 2) : rows;
  let tasks = Math.min(taskCount, taskRoom);
  // With tasks left over, their "+N more" line takes a row too.
  if (taskCount > tasks && eventCount === 0) tasks = Math.max(0, rows - 1);
  const left = rows - tasks - (taskCount > tasks ? 1 : 0);
  const events = eventCount <= left ? eventCount : Math.max(0, left - 1);
  return { tasks, events };
}
