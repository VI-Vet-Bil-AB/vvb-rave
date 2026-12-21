import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomView } from "../RoomView";
import { json } from "@/test/chatServer";
import { clearChatDrafts } from "@/lib/chatDrafts";
import type { ChatEmail, ChatMessage, ChatRoom } from "@/types/chat";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const T0 = new Date(2026, 5, 1, 12, 0).getTime();
const ROOM: ChatRoom = {
  id: "!alerts:chat.example.com",
  name: "alerts",
  network: null,
  is_group: true,
  direct: false,
  unread: 0,
  notifications: 0,
  ts: T0,
  last: null,
  avatar: null,
};
const enc = encodeURIComponent(ROOM.id);
const fileMsg = (n: number, filename: string, mimetype: string | null, size: number | null): ChatMessage => ({
  event_id: `$e${n}`,
  sender: "@alex:chat.example.com",
  sender_name: "Alex",
  own: false,
  ts: T0 + n * 60_000,
  body: null,
  formatted: null,
  kind: "media",
  msgtype: "m.file",
  filename,
  media: { msgtype: "m.file", mimetype, size, width: null, height: null, duration: null, mxc: "mxc://chat.example.com/x", encrypted: false, thumbnail: null },
});

const MAIL = '<!DOCTYPE html>\n<html><body><p>High CPU on web-1</p><img src="https://example.com/graph.png"></body></html>';

function setup(messages: ChatMessage[], files: Record<string, string>, emails: Record<string, ChatEmail> = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input).replace(/^.*\/api/, "");
    if (path === `/chat/rooms/${enc}/timeline?back=50`) return json(200, { messages, utd: 0, prev_available: false });
    const email = path.match(/\/media\/([^/?]+)\/email$/);
    if (email && emails[decodeURIComponent(email[1])]) return json(200, emails[decodeURIComponent(email[1])]);
    const media = path.match(/\/media\/([^/?]+)$/);
    if (media && files[decodeURIComponent(media[1])] !== undefined) return new Response(files[decodeURIComponent(media[1])], { status: 200 });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RoomView room={ROOM} />
    </QueryClientProvider>,
  );
  return { fetchMock };
}

afterEach(() => {
  clearChatDrafts();
  vi.unstubAllGlobals();
});

describe("emails posted to a chat (#191)", () => {
  it("shows a text/html file as an email card and opens it beside the room, with View source", async () => {
    const { fetchMock } = setup([fileMsg(1, "ALARM: High CPU", "text/html", MAIL.length)], { $e1: MAIL }, {
      $e1: { html: MAIL, remote_images: "load", email_theme: null },
    });
    const card = await screen.findByTestId("chat-email");
    expect(within(card).getByTestId("chat-email-subject").textContent).toBe("ALARM: High CPU");
    expect(screen.queryByTestId("chat-snippet")).toBeNull();
    // Nothing is fetched until it is opened.
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/media/"))).toBe(false);

    fireEvent.click(card);
    const panel = await screen.findByTestId("chat-email-panel");
    expect(within(panel).getByTestId("chat-email-panel-subject").textContent).toBe("ALARM: High CPU");
    // No sender or recipient in the file: no rows for them.
    expect(panel.textContent).not.toContain("From");
    await waitFor(() => expect(panel.querySelector("iframe")?.getAttribute("srcdoc") ?? "").toContain("High CPU on web-1"));
    expect(panel.querySelector("iframe")?.getAttribute("sandbox")).not.toContain("allow-scripts");
    expect(within(panel).getByTestId("chat-email-download").getAttribute("download")).toBe("ALARM: High CPU.html");

    fireEvent.click(within(panel).getByTestId("chat-email-source"));
    const source = await within(panel).findByTestId("chat-snippet");
    await waitFor(() => expect(within(source).getByTestId("chat-snippet-text").textContent).toContain("<!DOCTYPE html>"));

    fireEvent.click(within(panel).getByTestId("chat-email-close"));
    expect(screen.queryByTestId("chat-email-panel")).toBeNull();
  });

  it("holds remote images back as the setting says, until Show images", async () => {
    setup([fileMsg(1, "Weekly report", "text/html", MAIL.length)], {}, { $e1: { html: MAIL, remote_images: "ask", email_theme: null } });
    fireEvent.click(await screen.findByTestId("chat-email"));
    const panel = await screen.findByTestId("chat-email-panel");
    const banner = await within(panel).findByTestId("chat-email-remote");
    await waitFor(() => expect(panel.querySelector("iframe")?.getAttribute("srcdoc") ?? "").toContain('data-blocked-src="https://example.com/graph.png"'));
    fireEvent.click(within(banner).getByRole("button"));
    await waitFor(() => expect(within(panel).queryByTestId("chat-email-remote")).toBeNull());
    await waitFor(() => expect(panel.querySelector("iframe")?.getAttribute("srcdoc") ?? "").toContain('src="https://example.com/graph.png"'));
    expect(panel.querySelector("iframe")?.getAttribute("srcdoc") ?? "").not.toContain("data-blocked-src");
  });

  it("takes a text file that is a whole HTML document for an email, but not a snippet named as HTML", async () => {
    setup([fileMsg(1, "ALARM: Disk full", "text/plain", MAIL.length), fileMsg(2, "snippet.html", "text/plain", MAIL.length)], { $e1: MAIL, $e2: MAIL });
    const card = await screen.findByTestId("chat-email");
    expect(card.textContent).toContain("ALARM: Disk full");
    const snippet = await screen.findByTestId("chat-snippet");
    expect(snippet.textContent).toContain("snippet.html");
    expect(screen.getAllByTestId("chat-email")).toHaveLength(1);
  });
});
