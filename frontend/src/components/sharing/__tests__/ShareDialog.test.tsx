import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useUiStore } from "@/stores/useUiStore";
import { AddPerson, MemberList, ShareDialog, type ShareMember } from "../ShareDialog";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: vi.fn(), apiPut: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithIntl(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const members: ShareMember[] = [
  { key: "1", who: "bob@example.com", level: "edit" },
  { key: "2", who: "@carol:chat.example.com", name: "Carol", level: "owner", me: true },
  { key: "3", who: "@dan:chat.example.com", level: "edit", state: "invited" },
];

describe("ShareDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({ people: [], suggestions: [] });
  });

  it("lists people with their level in the common words, changes and removes where allowed", () => {
    const onChange = vi.fn();
    const onRemove = vi.fn();
    wrap(
      <MemberList
        kind="board"
        members={members}
        levelsOf={(m) => (m.me || m.state === "invited" ? null : ["view", "edit", "manage", "owner"])}
        onChange={onChange}
        canRemove={(m) => !m.me}
        onRemove={onRemove}
      />,
    );
    const rows = screen.getAllByTestId("share-member");
    expect(rows).toHaveLength(3);
    const pick = within(rows[0]).getByRole("combobox", { name: "Access for bob@example.com" });
    expect(Array.from(pick.querySelectorAll("option")).map((o) => o.textContent)).toEqual(["Can view", "Can edit", "Can manage", "Owner"]);
    fireEvent.change(pick, { target: { value: "manage" } });
    expect(onChange).toHaveBeenCalledWith(members[0], "manage");
    // The user themselves: a fixed level, no remove.
    expect(within(rows[1]).getByText("Owner")).toBeDefined();
    expect(within(rows[1]).getByText("(you)")).toBeDefined();
    expect(within(rows[1]).queryByRole("button")).toBeNull();
    expect(within(rows[2]).getByText("Invited: @dan:chat.example.com")).toBeDefined();
    fireEvent.click(within(rows[2]).getByRole("button", { name: "Remove @dan:chat.example.com" }));
    expect(onRemove).toHaveBeenCalledWith(members[2]);
  });

  it("adds someone with the level chosen and says what that level allows", async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    wrap(<AddPerson kind="calendar" source={{ type: "server" }} levels={["busy", "view", "edit"]} defaultLevel="view" onAdd={onAdd} />);
    expect(screen.getByTestId("share-level-hint").textContent).toBe("Sees every event, with its notes and guests");
    const add = screen.getByRole("button", { name: "Add" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Access" }), { target: { value: "busy" } });
    expect(screen.getByTestId("share-level-hint").textContent).toMatch(/never titles/);
    const box = screen.getByRole("combobox", { name: "Share with" });
    fireEvent.change(box, { target: { value: "  bob@example.com " } });
    fireEvent.click(add);
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith("bob@example.com", "busy"));
    await waitFor(() => expect((box as HTMLInputElement).value).toBe(""));
  });

  it("keeps the text when adding failed", async () => {
    const onAdd = vi.fn().mockRejectedValue(new Error("no"));
    wrap(<AddPerson kind="files" source={{ type: "server" }} levels={[]} onAdd={onAdd} />);
    // One level: nothing to choose.
    expect(screen.queryByRole("combobox", { name: "Access" })).toBeNull();
    const box = screen.getByRole("combobox", { name: "Share with" });
    fireEvent.change(box, { target: { value: "nobody@example.com" } });
    fireEvent.submit(screen.getByTestId("share-add"));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith("nobody@example.com", null));
    expect((box as HTMLInputElement).value).toBe("nobody@example.com");
  });

  it("links to all your sharing in Settings and has tabs", () => {
    act(() => useUiStore.setState({ viewMode: "calendar" }));
    const onClose = vi.fn();
    wrap(
      <ShareDialog title="Share Family" onClose={onClose} tabs={[{ id: "people", label: "Members", body: () => null }, { id: "log", label: "Log", body: () => <p>the log</p> }]}>
        <p>the people</p>
      </ShareDialog>,
    );
    expect(screen.getByText("the people")).toBeDefined();
    fireEvent.click(screen.getByRole("tab", { name: "Log" }));
    expect(screen.getByText("the log")).toBeDefined();
    fireEvent.click(screen.getByTestId("all-sharing-link"));
    expect(onClose).toHaveBeenCalled();
    expect(useUiStore.getState().viewMode).toBe("settings");
    expect(useUiStore.getState().settingsTab).toBe("sharing");
  });
});
