import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import type { CalendarEvent } from "@/types/calendar";
import type { Task, TaskList } from "@/types/task";
import { CalendarQuickList } from "../CalendarQuickList";
import { eventCalendarKeys, shownEvents, shownTasks } from "@/hooks/useCalendarQuickList";
import { withCalendarQuick } from "@/hooks/useDisplayPreferences";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPut: api.put, apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));

const list = (id: number, name: string): TaskList =>
  ({ id, name, color: "green", kind: "local", account_id: null, account: null, can_write: true, open: 0, detached: false, view: "list" }) as TaskList;

const ALL = ["rave:1", "google:3:alice@example.com", "google:3:holidays@example.com", "cal:21", "cal:30", "tasks:1"];

function setup(hidden: string[], put?: () => Promise<unknown>) {
  api.get.mockImplementation(async (path: string) => {
    if (path === "/health") return { status: "ok", capabilities: ["calendar_caldav", "calendar_subscriptions"] };
    if (path === "/settings/display") return { theme: "system", calendar_hidden_task_lists: [2], calendar_quick_hidden: hidden };
    if (path === "/calendar/google")
      return {
        configured: true,
        accounts: [
          {
            id: 3,
            email: "alice@example.com",
            calendars: [
              { calendar_id: "alice@example.com", summary: "Alice", color: "#039be5", access_role: "owner", primary: true, selected: true },
              { calendar_id: "holidays@example.com", summary: "Holidays", color: "#0b8043", access_role: "reader", primary: false, selected: true },
              { calendar_id: "off@example.com", summary: "Turned off", color: null, access_role: "reader", primary: false, selected: false },
            ],
          },
        ],
      };
    if (path === "/calendar/caldav")
      return {
        available: true,
        accounts: [
          {
            id: 8,
            name: "Home server",
            username: "bob",
            calendars_enabled: true,
            calendars: [
              { id: 21, name: "Family", color: "purple", visible: true },
              { id: 22, name: "Hidden in Settings", color: "red", visible: false },
            ],
          },
        ],
      };
    if (path === "/calendar/microsoft") return { available: false, accounts: [] };
    if (path === "/calendar/subscriptions")
      return { available: true, subscriptions: [{ id: 4, calendar_id: 30, name: "Football", host: "example.com", color: "orange", visible: true }] };
    if (path === "/tasks/lists") return { lists: [list(1, "Chores"), list(2, "Off in Settings")] };
    throw new Error(`unexpected ${path}`);
  });
  api.put.mockImplementation(
    put ??
      (async (_path: string, body: { calendar_quick?: { key: string; shown: boolean }; calendar_quick_hidden?: string[] }) => ({
        theme: "system",
        calendar_hidden_task_lists: [2],
        calendar_quick_hidden: body.calendar_quick_hidden ?? withCalendarQuick(hidden, body.calendar_quick!),
      })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <CalendarQuickList />
    </QueryClientProvider>,
  );
}

const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

describe("the calendar's quick list", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists the calendars on in Settings by account, and the task lists in the calendar", async () => {
    setup(["cal:30"]);
    await screen.findByRole("checkbox", { name: "Football" });
    await screen.findByRole("checkbox", { name: "Family" });
    await screen.findByRole("checkbox", { name: "Chores" });
    for (const heading of ["My calendars", "alice@example.com", "Home server", "Subscriptions", "Tasks"]) {
      expect(screen.getByRole("heading", { name: heading })).toBeDefined();
    }
    const alice = screen.getByRole("region", { name: "alice@example.com" });
    expect(within(alice).getAllByRole("checkbox").map((c) => c.closest("label")?.textContent)).toEqual(["Alice", "Holidays"]);
    expect(screen.queryByText("Turned off")).toBeNull();
    expect(screen.queryByText("Hidden in Settings")).toBeNull();
    expect(screen.queryByText("Off in Settings")).toBeNull();
    await waitFor(() => expect(box("Football").checked).toBe(false));
    expect(box("Rave").checked).toBe(true);
  });

  it("hides a calendar at once and saves it with the display preferences", async () => {
    let release: () => void = () => {};
    setup([], () => new Promise((resolve) => (release = () => resolve({ theme: "system", calendar_quick_hidden: ["google:3:holidays@example.com"] }))));
    await screen.findByRole("checkbox", { name: "Holidays" });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/settings/display"));
    fireEvent.click(box("Holidays"));
    await waitFor(() => expect(box("Holidays").checked).toBe(false));
    expect(api.put).toHaveBeenCalledWith("/settings/display", { calendar_quick: { key: "google:3:holidays@example.com", shown: false } });
    release();
    await waitFor(() => expect(box("Holidays").checked).toBe(false));
  });

  it("shows only one calendar from its ⋯ menu", async () => {
    setup([]);
    await screen.findByRole("checkbox", { name: "Chores" });
    await screen.findByRole("checkbox", { name: "Football" });
    await screen.findByRole("checkbox", { name: "Family" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "More for Family" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Show only this" }));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put).toHaveBeenCalledWith("/settings/display", { calendar_quick_hidden: ALL.filter((k) => k !== "cal:21") });
    await waitFor(() => expect(box("Rave").checked).toBe(false));
    expect(box("Family").checked).toBe(true);
  });

  it("shows all again", async () => {
    setup(["rave:1", "cal:21"]);
    await screen.findByRole("checkbox", { name: "Family" });
    await waitFor(() => expect(box("Family").checked).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(box("Family").checked).toBe(true));
    expect(box("Rave").checked).toBe(true);
    expect(api.put).toHaveBeenCalledWith("/settings/display", { calendar_quick_hidden: [] });
  });

  it("has Show all off while nothing is hidden", async () => {
    setup([]);
    await screen.findByRole("checkbox", { name: "Family" });
    expect((screen.getByRole("button", { name: "Show all" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("events and tasks of hidden calendars", () => {
  const ev = (id: string, calendars?: string[]) => ({ id, calendars }) as CalendarEvent;

  it("names an event's calendars", () => {
    expect(eventCalendarKeys(ev("0b6c8e2a-uuid"))).toEqual(["rave:1"]);
    expect(eventCalendarKeys(ev("cal:30:k1"))).toEqual(["cal:30"]);
    expect(eventCalendarKeys(ev("google:3:e1", ["google:3:alice@example.com"]))).toEqual(["google:3:alice@example.com"]);
    expect(eventCalendarKeys(ev("google:3:e1"))).toEqual([]);
  });

  it("leaves out the events of hidden calendars, unless also in a shown one", () => {
    const events = [
      ev("own"),
      ev("cal:30:k1"),
      ev("google:3:e1", ["google:3:holidays@example.com"]),
      ev("google:3:e2", ["google:3:holidays@example.com", "cal:30"]),
      ev("google:3:e3"),
    ];
    expect(shownEvents(events, new Set())).toBe(events);
    expect(shownEvents(events, new Set(["google:3:holidays@example.com"])).map((e) => e.id)).toEqual(["own", "cal:30:k1", "google:3:e2", "google:3:e3"]);
    expect(shownEvents(events, new Set(["google:3:holidays@example.com", "cal:30", "rave:1"])).map((e) => e.id)).toEqual(["google:3:e3"]);
  });

  it("leaves out the tasks of hidden lists", () => {
    const tasks = [{ id: "a", list_id: 1 }, { id: "b", list_id: 2 }] as Task[];
    expect(shownTasks(tasks, new Set(["tasks:2"])).map((t) => t.id)).toEqual(["a"]);
  });

  it("keeps the hidden list's order when one is shown or hidden", () => {
    expect(withCalendarQuick(undefined, { key: "cal:1", shown: false })).toEqual(["cal:1"]);
    expect(withCalendarQuick(["cal:1"], { key: "rave:1", shown: false })).toEqual(["cal:1", "rave:1"]);
    expect(withCalendarQuick(["cal:1", "rave:1"], { key: "cal:1", shown: true })).toEqual(["rave:1"]);
  });
});
