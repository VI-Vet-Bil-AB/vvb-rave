import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationSettings } from "../../NotificationSettings";
import { CHAT_ON, callsTo, json, stubChatServer } from "@/test/chatServer";
import type { ChatBridge, ChatRoom } from "@/types/chat";
import { LOCAL_QUIET_HOURS_KEY } from "@/lib/doNotDisturb";
import { useUiStore } from "@/stores/useUiStore";
import { useSettingsTarget } from "@/lib/settingsTarget";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const WHATSAPP: ChatBridge = {
  id: "whatsapp",
  name: "WhatsApp bridge",
  network: "whatsapp",
  login_flows: [],
  logins: [{ id: "4670000000", name: "+46 70 000 00 00", state: "CONNECTED", mute_key: "whatsapp:4670000000" }],
  active_login: null,
};
const SIGNAL: ChatBridge = { ...WHATSAPP, id: "signal", name: "Signal bridge", network: "signal", logins: [] };

const chatRoom = (over: Partial<ChatRoom>): ChatRoom => ({
  id: "!x:chat.example.com",
  name: "X",
  network: "whatsapp",
  is_group: true,
  direct: false,
  unread: 0,
  notifications: 0,
  ts: 1,
  last: null,
  avatar: null,
  notify: "all",
  notify_custom: false,
  snoozed_until: null,
  ...over,
});
const LATER = Date.now() + 3_600_000;
const ROOMS: ChatRoom[] = [
  chatRoom({ id: "!quiet", name: "Neighbours", notify: "off", notify_custom: true }),
  chatRoom({ id: "!busy", name: "Football club", notify: "mentions", notify_custom: true }),
  chatRoom({ id: "!nap", name: "Book club", notify: "off", notify_custom: true, snoozed_until: LATER }),
  chatRoom({ id: "!loud", name: "Bob", notify: "all", notify_custom: true }),
  chatRoom({ id: "!default", name: "Announcements", notify: "mentions", notify_custom: false }),
];

type Prefs = Record<string, unknown>;

function setup({ prefs = {}, bridges = [WHATSAPP, SIGNAL], chat = true }: { prefs?: Prefs; bridges?: ChatBridge[]; chat?: boolean } = {}) {
  let notify: Prefs = {
    enabled: true,
    sound: true,
    folders: ["INBOX"],
    updated_at: "",
    chat_enabled: true,
    chat_muted_networks: [],
    chat_muted_logins: [],
    pictures: true,
    reminders_enabled: true,
    boards_enabled: true,
    notices_enabled: true,
    dnd: { on: false, start: "22:00", end: "08:00" },
    dnd_saved: false,
    ...prefs,
  };
  let threads = [
    { thread_id: "t1", subject: "Weekly report", muted_at: "2026-12-01T10:00:00Z", messages: [] },
    { thread_id: "t2", subject: "", muted_at: "2026-12-02T10:00:00Z", messages: [] },
  ];
  const boards = [
    { list_id: 7, name: "Family", level: "me" },
    { list_id: 8, name: "Team", level: "off" },
  ];
  const fetchMock = stubChatServer({
    "GET /chat/state": () => json(200, chat ? CHAT_ON : { mode: null }),
    "GET /chat/bridges": () => json(200, { user_id: CHAT_ON.user_id, bridges }),
    "GET /chat/rooms": () => json(200, { rooms: ROOMS, invites: 0, bridge_rooms: [] }),
    "PUT /chat/rooms/!quiet/notify": () => json(200, { room: { ...ROOMS[0], notify: "all" } }),
    "PUT /chat/rooms/!nap/notify": () => json(200, { room: { ...ROOMS[2], notify: "all", snoozed_until: null } }),
    "GET /folders": () => json(200, { folders: [{ name: "INBOX" }, { name: "Work" }] }),
    "GET /mute": () => json(200, { threads }),
    "POST /mute/unmute": (body) => {
      const ids = (body as { thread_ids: string[] }).thread_ids;
      threads = threads.filter((t) => !ids.includes(t.thread_id));
      return json(200, { unmuted: ids.length, restored: 0 });
    },
    "GET /tasks/boards/notify": () => json(200, { boards }),
    "PUT /tasks/lists/8/notify": (body) => json(200, { level: (body as { level: string }).level, enabled: true }),
    "GET /settings/notifications": () => json(200, notify),
    "PUT /settings/notifications": (body) => {
      const b = body as Prefs & { dnd?: Prefs };
      notify = { ...notify, ...b, ...(b.dnd ? { dnd: { ...(notify.dnd as Prefs), ...b.dnd }, dnd_saved: true } : {}) };
      return json(200, notify);
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NotificationSettings />
    </QueryClientProvider>,
  );
  const puts = () => callsTo(fetchMock, "PUT", "/settings/notifications").map(([, init]) => JSON.parse(String(init?.body)));
  return { fetchMock, puts };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("Settings → Notifications", () => {
  it("has a block per kind, each with its switch, in order", async () => {
    setup();
    await screen.findByRole("switch", { name: "Chat" });
    for (const name of ["Mail", "Chat", "Calendar and tasks", "Boards", "About your account"]) {
      expect(screen.getByRole("switch", { name }).getAttribute("aria-checked"), name).toBe("true");
    }
    for (const id of [
      "setting-notifications-this-device",
      "setting-push-devices",
      "setting-notification-sound",
      "setting-notification-pictures",
      "setting-do-not-disturb",
      "setting-notifications",
      "setting-notify-folders",
      "setting-muted-conversations",
      "setting-chat-notifications",
      "setting-muted-chats",
      "setting-reminder-notifications",
      "setting-board-notifications",
      "setting-account-notices",
      "setting-test-notification",
    ]) {
      expect(document.getElementById(id), id).not.toBeNull();
    }
    expect(screen.getByText(/They come also during Do not disturb/)).toBeTruthy();
    expect(screen.getByText(/We recommend keeping this on/)).toBeTruthy();
  });

  it("shows reminders, boards and notices as the mail switch when an older server leaves them out", async () => {
    setup({ prefs: { enabled: false, reminders_enabled: undefined, boards_enabled: undefined, notices_enabled: undefined } });
    await screen.findByRole("switch", { name: "Chat" });
    for (const name of ["Mail", "Calendar and tasks", "Boards", "About your account"]) {
      expect(screen.getByRole("switch", { name }).getAttribute("aria-checked"), name).toBe("false");
    }
    expect(screen.getByRole("switch", { name: "Chat" }).getAttribute("aria-checked")).toBe("true");
  });

  it("turns each kind on and off by itself", async () => {
    const { puts } = setup({ prefs: { enabled: false, reminders_enabled: false, boards_enabled: false, notices_enabled: false } });
    fireEvent.click(await screen.findByRole("switch", { name: "Calendar and tasks" }));
    await waitFor(() => expect(puts()).toEqual([{ reminders_enabled: true }]));
    fireEvent.click(screen.getByRole("switch", { name: "Boards" }));
    fireEvent.click(screen.getByRole("switch", { name: "About your account" }));
    fireEvent.click(screen.getByRole("switch", { name: "Mail" }));
    await waitFor(() => expect(puts()).toHaveLength(4));
    expect(puts().slice(1)).toEqual([{ boards_enabled: true }, { notices_enabled: true }, { enabled: true }]);
  });

  it("leaves chat and boards out without chat", async () => {
    setup({ chat: false });
    await screen.findByRole("switch", { name: "Mail" });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole("switch", { name: "Chat" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Boards" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Calendar and tasks" })).toBeTruthy();
  });

  it("lists the muted conversations and unmutes one", async () => {
    const { fetchMock } = setup();
    const list = await screen.findByTestId("mail-muted-list");
    expect(screen.getByText("Muted conversations (2)")).toBeTruthy();
    const rows = within(list).getAllByTestId("mail-muted-row");
    expect(within(rows[0]).getByText("Weekly report")).toBeTruthy();
    expect(within(rows[1]).getByText("(no subject)")).toBeTruthy();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Unmute Weekly report" }));
    await waitFor(() => expect(callsTo(fetchMock, "POST", "/mute/unmute")).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, "POST", "/mute/unmute")[0][1]?.body)).thread_ids).toEqual(["t1"]);
    await waitFor(() => expect(screen.getByText("Muted conversations (1)")).toBeTruthy());
  });

  it("lists each shared board with its level and changes one", async () => {
    const { fetchMock } = setup();
    const team = await screen.findByRole("combobox", { name: "Notifications from Team" });
    const family = screen.getByRole("combobox", { name: "Notifications from Family" }) as HTMLSelectElement;
    expect(family.value).toBe("me");
    expect(Array.from(family.options).map((o) => o.textContent)).toEqual(["Everything", "Only what concerns me", "Muted"]);
    expect((team as HTMLSelectElement).value).toBe("off");
    fireEvent.change(team, { target: { value: "all" } });
    await waitFor(() => expect(callsTo(fetchMock, "PUT", "/tasks/lists/8/notify")).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, "PUT", "/tasks/lists/8/notify")[0][1]?.body))).toEqual({ level: "all" });
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Notifications from Team" }) as HTMLSelectElement).value).toBe("all"));
  });

  it("turns chat notifications off per network and overall, and says Muted beside a network that is off", async () => {
    const { puts } = setup();
    const signal = await screen.findByRole("switch", { name: "Notifications from Signal" });
    expect(screen.getByRole("switch", { name: "Notifications from WhatsApp" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "Notifications from Other Matrix chats" })).toBeTruthy();
    fireEvent.click(signal);
    await waitFor(() => expect(puts()).toEqual([{ chat_muted_networks: ["signal"] }]));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Notifications from Signal" }).getAttribute("aria-checked")).toBe("false"));
    const row = screen.getByRole("switch", { name: "Notifications from Signal" }).closest("[data-testid=chat-notify-network]") as HTMLElement;
    expect(within(row).getByText("Muted")).toBeTruthy();

    fireEvent.click(screen.getByRole("switch", { name: "Chat" }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toEqual({ chat_enabled: false });
    await waitFor(() => expect((screen.getByRole("switch", { name: "Notifications from WhatsApp" }) as HTMLButtonElement).disabled).toBe(true));
  });

  it("turns notifications off for one of a network's logins", async () => {
    const second = { id: "4670000001", name: "+46 70 000 00 01", state: "CONNECTED", mute_key: "whatsapp:4670000001" };
    const { puts } = setup({ bridges: [{ ...WHATSAPP, logins: [...WHATSAPP.logins!, second] }, SIGNAL] });
    const toggle = await screen.findByRole("switch", { name: "Notifications from +46 70 000 00 01 (WhatsApp)" });
    expect(screen.getByRole("switch", { name: "Notifications from +46 70 000 00 00 (WhatsApp)" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(puts()).toEqual([{ chat_muted_logins: ["whatsapp:4670000001"] }]));
  });

  it("lists the chats with their own notifications, muted for a while first, and unmutes them", async () => {
    const { fetchMock } = setup();
    const list = await screen.findByTestId("chat-muted-list");
    expect(screen.getByText("Chats with their own notifications (3)")).toBeTruthy();
    const rows = within(list).getAllByTestId("chat-muted-room");
    // Not the chat set to every message, nor one that is mentions only by default.
    expect(rows.map((r) => r.querySelector(".truncate")?.textContent)).toEqual(["Book club", "Neighbours", "Football club"]);
    expect(within(rows[0]).getByText(/^Muted until /)).toBeTruthy();
    expect(within(rows[1]).getByText("Muted")).toBeTruthy();
    expect(within(rows[2]).getByText("Mentions and replies only")).toBeTruthy();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Unmute Book club" }));
    await waitFor(() => expect(callsTo(fetchMock, "PUT", "/chat/rooms/!nap/notify")).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, "PUT", "/chat/rooms/!nap/notify")[0][1]?.body))).toEqual({ unsnooze: true });
    fireEvent.click(within(rows[1]).getByRole("button", { name: "Unmute Neighbours" }));
    await waitFor(() => expect(callsTo(fetchMock, "PUT", "/chat/rooms/!quiet/notify")).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, "PUT", "/chat/rooms/!quiet/notify")[0][1]?.body))).toEqual({ level: "all" });
  });

  it("saves Do not disturb on the server with the browser's zone", async () => {
    const { puts } = setup();
    fireEvent.click(await screen.findByRole("switch", { name: "Do not disturb" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].dnd.on).toBe(true);
    expect(typeof puts()[0].dnd.tz).toBe("string");
    expect(await screen.findByText("Overnight")).toBeTruthy();
  });

  it("mutes everything for an hour, says until when, and unmutes now", async () => {
    const { puts } = setup();
    const before = Date.now();
    fireEvent.click(await screen.findByTestId("dnd-mute-hour"));
    await waitFor(() => expect(puts()).toHaveLength(1));
    const until = puts()[0].dnd.until as number;
    expect(until - before).toBeGreaterThanOrEqual(3_600_000);
    expect(until - before).toBeLessThan(3_660_000);
    const row = document.getElementById("setting-mute-everything")!;
    await waitFor(() => expect(within(row).getByText(/^Muted until /)).toBeTruthy());
    fireEvent.click(screen.getByTestId("dnd-unmute-now"));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1].dnd.until).toBe(0);
  });
});

describe("quiet hours kept in this browser", () => {
  it("are brought over once, said so, and the local copy goes", async () => {
    localStorage.setItem(LOCAL_QUIET_HOURS_KEY, JSON.stringify({ enabled: true, start: "23:00", end: "06:30" }));
    const { puts } = setup();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].dnd).toMatchObject({ on: true, start: "23:00", end: "06:30" });
    await waitFor(() => expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).toBeNull());
    expect(toast).toHaveBeenCalledWith("Do not disturb now applies to all your devices");
    await waitFor(() => expect(screen.getByRole("switch", { name: "Do not disturb" }).getAttribute("aria-checked")).toBe("true"));
  });

  it("are not brought over when Do not disturb was set already, and are dropped", async () => {
    localStorage.setItem(LOCAL_QUIET_HOURS_KEY, JSON.stringify({ enabled: true, start: "23:00", end: "06:30" }));
    const { puts } = setup({ prefs: { dnd_saved: true } });
    await screen.findByRole("switch", { name: "Do not disturb" });
    await waitFor(() => expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).toBeNull());
    expect(puts()).toEqual([]);
  });

  it("that were off are dropped without a word", async () => {
    localStorage.setItem(LOCAL_QUIET_HOURS_KEY, JSON.stringify({ enabled: false, start: "23:00", end: "06:30" }));
    const { puts } = setup();
    await screen.findByRole("switch", { name: "Do not disturb" });
    await waitFor(() => expect(localStorage.getItem(LOCAL_QUIET_HOURS_KEY)).toBeNull());
    expect(puts()).toEqual([]);
  });
});

describe("the way here from other places", () => {
  it("a board's level picker leads to the boards on this page", async () => {
    const { BoardNotifyLevelPicker } = await import("@/components/tasks/BoardNotifyLevel");
    stubChatServer({ "GET /tasks/lists/7/notify": () => json(200, { level: "me", enabled: true }) });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BoardNotifyLevelPicker listId={7} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Notification settings…" }));
    expect(useUiStore.getState().settingsTab).toBe("notifications");
    expect(useSettingsTarget.getState().id).toBe("setting-board-notifications");
  });
});
