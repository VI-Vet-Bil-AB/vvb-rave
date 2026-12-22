import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { RoomView } from "../RoomView";
import { ConfirmDialogHost } from "@/components/shared/ConfirmDialog";
import { json } from "@/test/chatServer";
import { clearChatDrafts } from "@/lib/chatDrafts";
import type { ChatMessage, ChatRoom, ChatState } from "@/types/chat";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const MB = 1024 * 1024;
const T0 = new Date(2026, 5, 1, 12, 0).getTime();
const ROOM: ChatRoom = {
  id: "!wa:chat.example.com",
  name: "Alice",
  network: "whatsapp",
  is_group: false,
  direct: true,
  unread: 0,
  notifications: 0,
  ts: T0,
  last: null,
  avatar: null,
  account: "main",
};
const enc = encodeURIComponent(ROOM.id);
const STATE: ChatState = {
  mode: "internal",
  server_name: "chat.example.com",
  connected: true,
  user_id: "@alice:chat.example.com",
  bridges_available: true,
  max_upload: 500 * MB,
  unkept_from: 100 * MB,
};

/** A file that says it is `size` bytes without holding them. */
function bigFile(name: string, size: number): File {
  const f = new File(["x"], name, { type: "application/zip" });
  Object.defineProperty(f, "size", { value: size });
  return f;
}

function setup(room: ChatRoom, messages: ChatMessage[] = []) {
  const sent: FormData[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace(/^.*\/api/, "");
      const method = init?.method ?? "GET";
      if (path === "/chat/state") return json(200, STATE);
      if (method === "GET" && path === `/chat/rooms/${enc}/timeline?back=50`) return json(200, { messages, utd: 0, prev_available: false });
      if (method === "POST" && path === `/chat/rooms/${enc}/attachments`) {
        sent.push(init?.body as FormData);
        return json(200, { status: "sent", kept: true });
      }
      if (method === "POST") return json(200, { status: "ok" });
      return json(404, { error: "not found" });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RoomView room={room} />
      <ConfirmDialogHost />
    </QueryClientProvider>,
  );
  return { sent };
}

/** Pick a file with + → Upload file, once the chat state (the limits) is there. */
async function pick(file: File) {
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/chat/state"))).toBe(true));
  await new Promise((r) => setTimeout(r, 0));
  fireEvent.click(await screen.findByTestId("chat-add"));
  fireEvent.change(await screen.findByTestId("chat-file-input"), { target: { files: [file] } });
}

async function stageAndSend(file: File) {
  await pick(file);
  await waitFor(() => expect(screen.getByTestId("chat-staged").textContent).toContain(file.name));
  fireEvent.click(screen.getByTestId("chat-send"));
}

afterEach(() => {
  clearChatDrafts();
  vi.unstubAllGlobals();
  vi.mocked(toast.error).mockClear();
});

describe("large chat files", () => {
  it("refuses a file over the server's limit before uploading, naming the limit", async () => {
    const { sent } = setup(ROOM);
    await pick(bigFile("huge.zip", 600 * MB));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("huge.zip")));
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toContain("500");
    expect(sent).toHaveLength(0);
  });

  it("asks whether to keep a large file sent to a bridged chat, and sends keep=0 by default", async () => {
    const { sent } = setup(ROOM);
    await stageAndSend(bigFile("trip.zip", 200 * MB));
    const drop = await screen.findByRole("button", { name: "Send, don't keep" });
    expect(screen.getByRole("button", { name: "Send and keep" })).toBeTruthy();
    fireEvent.click(drop);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].get("keep")).toBe("0");
  });

  it("does not ask in a plain Matrix room", async () => {
    const { sent } = setup({ ...ROOM, network: null });
    await stageAndSend(bigFile("trip.zip", 200 * MB));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].get("keep")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send, don't keep" })).toBeNull();
  });

  it("shows a file sent not to keep without a download", async () => {
    const m: ChatMessage = {
      event_id: "$big",
      sender: "@alice:chat.example.com",
      sender_name: "Alice",
      own: true,
      ts: T0,
      body: null,
      formatted: null,
      kind: "media",
      msgtype: "m.video",
      filename: "trip.zip",
      media: { msgtype: "m.file", mimetype: "video/mp4", size: 200 * MB, width: null, height: null, duration: null, mxc: "mxc://chat.example.com/big", encrypted: false, thumbnail: null, not_kept: true },
    };
    setup(ROOM, [m]);
    const card = await screen.findByTestId("chat-file-not-kept");
    expect(card.textContent).toContain("Sent, not kept on this server");
    expect(card.querySelector("a")).toBeNull();
    expect(screen.queryByTestId("chat-file")).toBeNull();
  });
});
