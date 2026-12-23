import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TAGS = [
  { id: "t1", name: "Receipt", color: "#0a0", keyword: "receipt", message_count: 0, file_count: 4, note_count: 0 },
  { id: "t2", name: "Work", color: "#00a", keyword: "work", message_count: 7, file_count: 0, note_count: 0 },
  { id: "t3", name: "Ideas", color: "#a00", keyword: "ideas", message_count: 0, file_count: 0, note_count: 2 },
  { id: "t4", name: "Fresh", color: "#aaa", keyword: "fresh", message_count: 0, file_count: 0, note_count: 0 },
];

const { create, toastError } = vi.hoisted(() => ({ create: vi.fn(), toastError: vi.fn() }));

vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({ data: { tags: TAGS } }),
  useCreateTag: () => ({ mutate: create, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));

import { TagMenu, TagChecklist } from "../parts";
import { DropdownMenu } from "radix-ui";

function open(area: "files" | "notes", applied: string[] = [], onToggle = vi.fn()) {
  render(<TagMenu area={area} applied={new Set(applied)} onToggle={onToggle} trigger={<button type="button">Add tag</button>} />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Add tag" }), { button: 0, pointerType: "mouse" });
  return onToggle;
}

const items = () => screen.queryAllByRole("menuitemcheckbox").map((i) => i.textContent);

const find = () => screen.getByRole("textbox", { name: "Find or create a tag" });

describe("Files and Notes tag menus", () => {
  beforeEach(() => vi.clearAllMocks());

  it("list the tags used there and new ones; typing finds the others", async () => {
    const onToggle = open("files");
    await screen.findByTestId("files-tag-menu");
    expect(items()).toEqual(["Receipt", "Fresh"]);
    expect(screen.getByTestId("tags-elsewhere").textContent).toBe("2 more tags are used elsewhere: type to find them");
    fireEvent.change(find(), { target: { value: "wo" } });
    expect(items()).toEqual(["Work"]);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Work" }));
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "t2" }), true);
  });

  it("show a note's own tags whatever else uses them", async () => {
    open("notes", ["t2"]);
    await screen.findByTestId("files-tag-menu");
    expect(items()).toEqual(["Work", "Ideas", "Fresh"]);
  });

  it("offer to create a name nothing matches", async () => {
    open("notes");
    await screen.findByTestId("files-tag-menu");
    fireEvent.change(find(), { target: { value: "zzz" } });
    // A name no tag has: offered to create instead.
    expect(screen.queryByText("No matching tags")).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Create tag “zzz”" })).toBeTruthy();
  });

  it("create a typed tag and put it on the item", async () => {
    const onToggle = open("files");
    await screen.findByTestId("files-tag-menu");
    fireEvent.change(find(), { target: { value: "  Invoices " } });
    expect(items()).toEqual([]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Create tag “Invoices”" }));
    expect(create).toHaveBeenCalledWith({ name: "Invoices" }, expect.anything());
    const made = { id: "t9", name: "Invoices", color: "#6b7280", keyword: "invoices" };
    act(() => create.mock.calls[0][1].onSuccess(made));
    expect(onToggle).toHaveBeenCalledWith(made, true);
    // The menu stays open, the field emptied.
    expect((find() as HTMLInputElement).value).toBe("");
  });

  it("offer no create for a name a tag has (any case), only beside partial matches", async () => {
    open("files");
    await screen.findByTestId("files-tag-menu");
    fireEvent.change(find(), { target: { value: "work" } });
    expect(screen.queryByTestId("tag-menu-create")).toBeNull();
    fireEvent.change(find(), { target: { value: "Wor" } });
    expect(items()).toEqual(["Work"]);
    expect(screen.getByRole("menuitem", { name: "Create tag “Wor”" })).toBeTruthy();
  });

  it("Enter creates when nothing matches, and toggles the first tag found otherwise", async () => {
    const onToggle = open("notes", ["t2"]);
    await screen.findByTestId("files-tag-menu");
    fireEvent.change(find(), { target: { value: "work" } });
    fireEvent.keyDown(find(), { key: "Enter" });
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "t2" }), false);
    fireEvent.change(find(), { target: { value: "Travel" } });
    fireEvent.keyDown(find(), { key: "Enter" });
    expect(create).toHaveBeenCalledWith({ name: "Travel" }, expect.anything());
  });

  it("show a server error and keep the text", async () => {
    const onToggle = open("files");
    await screen.findByTestId("files-tag-menu");
    fireEvent.change(find(), { target: { value: "Travel" } });
    fireEvent.keyDown(find(), { key: "Enter" });
    act(() => create.mock.calls[0][1].onError(new Error("Tag already exists")));
    expect(toastError).toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
    expect((find() as HTMLInputElement).value).toBe("Travel");
  });

  it("can leave create out (only finding)", async () => {
    render(
      <DropdownMenu.Root open>
        <DropdownMenu.Content>
          <TagChecklist area="files" applied={new Set()} onToggle={vi.fn()} menu="dropdown" allowCreate={false} />
        </DropdownMenu.Content>
      </DropdownMenu.Root>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Find a tag" }), { target: { value: "zzz" } });
    expect(screen.getByText("No matching tags")).toBeTruthy();
    expect(screen.queryByTestId("tag-menu-create")).toBeNull();
  });
});
