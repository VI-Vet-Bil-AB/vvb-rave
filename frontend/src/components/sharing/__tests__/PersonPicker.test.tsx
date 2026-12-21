import { useState } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { loginToMxid, PersonPicker, type PersonSource } from "../PersonPicker";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPut: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));

function Harness({ source, exclude, onPick }: { source: PersonSource; exclude?: string[]; onPick: (who: string) => void }) {
  const [text, setText] = useState("");
  return <PersonPicker source={source} value={text} onChange={setText} onPick={(w) => {
        onPick(w);
        setText(w);
      }} exclude={exclude} label="Share with" />;
}

function setup(source: PersonSource, exclude?: string[]) {
  const onPick = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <Harness source={source} exclude={exclude} onPick={onPick} />
    </QueryClientProvider>,
  );
  return onPick;
}

describe("PersonPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/sharing/people")) return { people: [{ login: "bob@example.com", seen_in: ["calendar", "files"] }] };
      if (path.startsWith("/contacts/autocomplete")) return { suggestions: [{ email: "bob@example.com", name: "Bob" }, { email: "bonnie@example.com", name: "Bonnie" }] };
      throw new Error(`unexpected ${path}`);
    });
  });

  it("suggests people you share with, then contacts, then what is typed; never a list of users", async () => {
    setup({ type: "server" });
    const box = screen.getByRole("combobox", { name: "Share with" });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "bo" } });
    const list = await screen.findByRole("listbox");
    await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(3));
    const names = within(list).getAllByRole("option").map((o) => o.textContent);
    expect(names).toEqual(["bob@example.comYou share a calendar, files", "Bonniebonnie@example.com · Contact", "Share with bo"]);
    expect(api.get).toHaveBeenCalledWith("/sharing/people?q=bo&limit=8");
  });

  it("picks with the arrow keys and Enter, and leaves out who is already there", async () => {
    const onPick = setup({ type: "server" }, ["BOB@example.com"]);
    const box = screen.getByRole("combobox", { name: "Share with" });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "bo" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("bonnie@example.com");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("offers a login as its Matrix ID on this server's chat", async () => {
    api.post.mockResolvedValue({ people: [] });
    const onPick = setup({ type: "matrix", account: "main", internalServer: "chat.example.com" });
    const box = screen.getByRole("combobox", { name: "Share with" });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "Bob.Smith@example.com" } });
    fireEvent.mouseDown(await screen.findByRole("option", { name: /@bob\.smith:chat\.example\.com/ }));
    expect(onPick).toHaveBeenCalledWith("@bob.smith:chat.example.com");
  });

  it("filters a list it is given", async () => {
    const onPick = setup({ type: "list", people: ["alice@example.com", "bob@example.com"] });
    const box = screen.getByRole("combobox", { name: "Share with" });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "bob" } });
    fireEvent.mouseDown(await screen.findByRole("option", { name: "bob@example.com" }));
    expect(onPick).toHaveBeenCalledWith("bob@example.com");
    expect(api.get).not.toHaveBeenCalled();
  });

  it("makes a Matrix ID from a login as the server does", () => {
    expect(loginToMxid("Åsa.Öberg@example.com", "chat.example.com")).toBe("@asa.oberg:chat.example.com");
    expect(loginToMxid("a+b..c@example.com", "x.example")).toBe("@a_b.c:x.example");
    expect(loginToMxid("@@example.com", "x.example")).toBe("@user:x.example");
  });
});
