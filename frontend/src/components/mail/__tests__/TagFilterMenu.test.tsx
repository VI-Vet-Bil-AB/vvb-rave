import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tag } from "@/types/tag";

const m = vi.hoisted(() => ({
  mobile: false,
  tags: [] as { id: string; name: string; color: string }[],
  applied: [] as { id: string }[],
  addTag: vi.fn(),
  removeTag: vi.fn(),
  createTag: vi.fn(),
  bulkTag: vi.fn(),
  bulkUntag: vi.fn(),
  release: vi.fn(),
}));

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => m.mobile }));
vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({ data: { tags: m.tags } }),
  useMessageTags: () => ({ data: { tags: m.applied } }),
  useAddTagToMessage: () => ({ mutate: m.addTag }),
  useRemoveTagFromMessage: () => ({ mutate: m.removeTag }),
  useCreateTag: () => ({ mutate: m.createTag, isPending: false }),
}));
vi.mock("@/components/shared/DemoLocked", async (orig) => ({
  ...(await orig<typeof import("@/components/shared/DemoLocked")>()),
  useDemo: () => false,
}));
vi.mock("../useBulkActions", () => ({
  useBulkActions: () => ({
    selectedUids: ["INBOX:1", "INBOX:2"],
    activeFolder: "INBOX",
    folders: [],
    allTags: m.tags,
    isBusy: false,
    clearBulkSelection: vi.fn(),
    handleBulkTag: m.bulkTag,
    handleBulkUntag: m.bulkUntag,
    canArchive: true,
    canSpam: false,
    canSnooze: false,
    canUnsnooze: false,
    allMatching: false,
    matchingCount: null,
    allMuted: false,
    releaseImplicitSelection: m.release,
  }),
}));

import { TagPicker } from "../TagPicker";
import { BulkActionBar } from "../BulkActionBar";
import { filterTags, offersCreate } from "../TagFilterMenu";
import { useUiStore } from "@/stores/useUiStore";

const TAGS: Tag[] = [
  { id: "t1", name: "Receipts", color: "#0a0" },
  { id: "t2", name: "Travel", color: "#00a" },
  { id: "t3", name: "Work/Reports", color: "#a00" },
] as Tag[];

const options = () => screen.getAllByRole("option").map((o) => o.textContent);
const highlighted = () => screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true")?.textContent;
const field = () => screen.getByRole("combobox");

function openPicker() {
  const onOpenChange = vi.fn();
  const utils = render(<TagPicker folder="INBOX" uid={7} open onOpenChange={onOpenChange} />);
  return { ...utils, onOpenChange };
}

beforeEach(() => {
  m.mobile = false;
  m.tags = TAGS;
  m.applied = [{ id: "t2" }];
  vi.clearAllMocks();
});
afterEach(() => {
  document.body.innerHTML = "";
});

describe("filterTags / offersCreate", () => {
  it("matches any part of the name in any case", () => {
    expect(filterTags(TAGS, "REP").map((t) => t.name)).toEqual(["Work/Reports"]);
    expect(filterTags(TAGS, "  r ").map((t) => t.name)).toEqual(["Receipts", "Travel", "Work/Reports"]);
    expect(filterTags(TAGS, "")).toBe(TAGS);
  });

  it("offers Create only for a name no tag has (any case)", () => {
    expect(offersCreate(TAGS, "travel")).toBe(false);
    expect(offersCreate(TAGS, "trav")).toBe(true);
    expect(offersCreate(TAGS, "   ")).toBe(false);
  });
});

describe("TagPicker (one message)", () => {
  it("focuses the field when it opens and narrows the list as you type", async () => {
    openPicker();
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(options()).toEqual(["Receipts", "Travel", "Work/Reports"]);
    // The tag the message has keeps its check mark.
    expect(screen.getByRole("option", { name: "Travel" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.change(field(), { target: { value: "re" } });
    expect(options()).toEqual(["Receipts", "Work/Reports", "Create tag “re”"]);
    fireEvent.change(field(), { target: { value: "zzz" } });
    expect(options()).toEqual(["Create tag “zzz”"]);
  });

  it("does not focus the field on a phone (no keyboard popping up)", async () => {
    m.mobile = true;
    openPicker();
    await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(document.activeElement).not.toBe(field());
  });

  it("moves with the arrow keys and toggles the highlighted tag with Enter", () => {
    openPicker();
    expect(highlighted()).toBe("Receipts");
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(highlighted()).toBe("Travel");
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    expect(highlighted()).toBe("Work/Reports");

    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "Enter" });
    // Travel is on the message already: Enter takes it off.
    expect(m.removeTag).toHaveBeenCalledWith({ tagId: "t2", messageUid: 7, messageFolder: "INBOX" });

    fireEvent.change(field(), { target: { value: "work" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(m.addTag).toHaveBeenCalledWith({ tagId: "t3", messageUid: 7, messageFolder: "INBOX" });
  });

  it("creates a tag named as typed and puts it on the message", () => {
    m.createTag.mockImplementation((_vars, opts) => opts.onSuccess({ id: "t9", name: "Invoices", color: "#999" }));
    openPicker();
    fireEvent.change(field(), { target: { value: " Invoices " } });
    expect(highlighted()).toBe("Create tag “Invoices”");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(m.createTag).toHaveBeenCalledWith({ name: "Invoices" }, expect.anything());
    expect(m.addTag).toHaveBeenCalledWith({ tagId: "t9", messageUid: 7, messageFolder: "INBOX" });
  });

  it("closes on Escape and gives the focus back to where it was", async () => {
    const before = document.createElement("button");
    document.body.appendChild(before);
    before.focus();
    const { onOpenChange } = openPicker();
    await waitFor(() => expect(document.activeElement).toBe(field()));

    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    fireEvent.keyDown(field(), { key: "Escape" });
    document.removeEventListener("keydown", outer);

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(document.activeElement).toBe(before);
    // The shortcuts behind it (Escape closes the message) never saw the key.
    expect(outer).not.toHaveBeenCalled();
  });

  it("leaves the focus nowhere when it was nowhere (the list's cursor)", async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    openPicker();
    await waitFor(() => expect(document.activeElement).toBe(field()));
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("BulkActionBar (a selection, or the row under the cursor)", () => {
  function openBulk() {
    render(<BulkActionBar />);
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
  }

  beforeEach(() => {
    useUiStore.setState({ effectiveAnimationMode: "off" } as Partial<ReturnType<typeof useUiStore.getState>>);
  });

  it("filters and adds the picked tag to the selection", async () => {
    openBulk();
    await waitFor(() => expect(document.activeElement).toBe(field()));
    fireEvent.change(field(), { target: { value: "trav" } });
    expect(options()).toEqual(["Travel", "Create tag “trav”"]);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(m.bulkTag).toHaveBeenCalledWith("t2");
  });

  it("creates the tag and adds it to the whole selection", () => {
    m.createTag.mockImplementation((_vars, opts) => opts.onSuccess({ id: "t9", name: "Later", color: "#999" }));
    openBulk();
    fireEvent.change(field(), { target: { value: "Later" } });
    fireEvent.click(screen.getByRole("option", { name: "Create tag “Later”" }));
    expect(m.createTag).toHaveBeenCalledWith({ name: "Later" }, expect.anything());
    expect(m.bulkTag).toHaveBeenCalledWith("t9");
  });

  it("keeps the remove-tag buttons beside the filtered tags", () => {
    openBulk();
    fireEvent.change(field(), { target: { value: "rec" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove tag “Receipts”" }));
    expect(m.bulkUntag).toHaveBeenCalledWith("t1");
  });

  it("Escape lets go of a row selected only for the key", () => {
    openBulk();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(m.release).toHaveBeenCalled();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("tags used elsewhere", () => {
  // Work: on messages; Receipts: only on files; Ideas: only on notes; Fresh: nowhere yet.
  const SCOPED = [
    { id: "t1", name: "Receipts", color: "#0a0", message_count: 0, file_count: 4, note_count: 0 },
    { id: "t2", name: "Work", color: "#00a", message_count: 3, file_count: 0, note_count: 0 },
    { id: "t3", name: "Ideas", color: "#a00", message_count: 0, file_count: 0, note_count: 2 },
    { id: "t4", name: "Fresh", color: "#aaa", message_count: 0, file_count: 0, note_count: 0 },
  ] as Tag[];

  beforeEach(() => {
    m.tags = SCOPED;
    m.applied = [];
  });

  it("lists Mail's tags and new ones until something is typed, then every tag", () => {
    openPicker();
    expect(options()).toEqual(["Work", "Fresh"]);
    expect(screen.getByTestId("tags-elsewhere").textContent).toBe("2 more tags are used elsewhere: type to find them");
    fireEvent.change(field(), { target: { value: "e" } });
    expect(options()).toEqual(["Receipts", "Ideas", "Fresh", "Create tag “e”"]);
    expect(screen.queryByTestId("tags-elsewhere")).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Receipts" }));
    expect(m.addTag).toHaveBeenCalledWith({ tagId: "t1", messageUid: 7, messageFolder: "INBOX" });
  });

  it("keeps a tag the message has, wherever else it is used", () => {
    m.applied = [{ id: "t3" }];
    openPicker();
    expect(options()).toEqual(["Work", "Ideas", "Fresh"]);
    expect(screen.getByTestId("tags-elsewhere").textContent).toBe("1 more tag is used elsewhere: type to find it");
  });

  it("does not offer Create for a tag used only elsewhere", () => {
    openPicker();
    fireEvent.change(field(), { target: { value: "receipts" } });
    expect(options()).toEqual(["Receipts"]);
  });
});
