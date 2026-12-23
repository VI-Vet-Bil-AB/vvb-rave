import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const TAGS = [
  { id: "t1", name: "Receipt", color: "#0a0", keyword: "receipt", message_count: 0, file_count: 4, note_count: 0 },
  { id: "t2", name: "Work", color: "#00a", keyword: "work", message_count: 7, file_count: 0, note_count: 0 },
  { id: "t3", name: "Ideas", color: "#a00", keyword: "ideas", message_count: 0, file_count: 0, note_count: 2 },
  { id: "t4", name: "Fresh", color: "#aaa", keyword: "fresh", message_count: 0, file_count: 0, note_count: 0 },
];

vi.mock("@/hooks/useTags", () => ({ useTags: () => ({ data: { tags: TAGS } }) }));

import { TagMenu } from "../parts";

function open(area: "files" | "notes", applied: string[] = [], onToggle = vi.fn()) {
  render(<TagMenu area={area} applied={new Set(applied)} onToggle={onToggle} trigger={<button type="button">Add tag</button>} />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Add tag" }), { button: 0, pointerType: "mouse" });
  return onToggle;
}

const items = () => screen.getAllByRole("menuitemcheckbox").map((i) => i.textContent);

describe("Files and Notes tag menus", () => {
  it("list the tags used there and new ones; typing finds the others", async () => {
    const onToggle = open("files");
    await screen.findByTestId("files-tag-menu");
    expect(items()).toEqual(["Receipt", "Fresh"]);
    expect(screen.getByTestId("tags-elsewhere").textContent).toBe("2 more tags are used elsewhere: type to find them");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a tag" }), { target: { value: "wo" } });
    expect(items()).toEqual(["Work"]);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Work" }));
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "t2" }), true);
  });

  it("show a note's own tags whatever else uses them", async () => {
    open("notes", ["t2"]);
    await screen.findByTestId("files-tag-menu");
    expect(items()).toEqual(["Work", "Ideas", "Fresh"]);
  });

  it("say when nothing matches", async () => {
    open("notes");
    await screen.findByTestId("files-tag-menu");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a tag" }), { target: { value: "zzz" } });
    expect(screen.getByText("No matching tags")).toBeTruthy();
  });
});
