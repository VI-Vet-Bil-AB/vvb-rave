import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TagSection } from "../TagSection";
import { useUiStore } from "@/stores/useUiStore";

const tag = (id: string, name: string, counts: { mail?: number; files?: number; notes?: number }, show_in_sidebar = true) => ({
  id,
  name,
  color: "#22c55e",
  keyword: id,
  message_count: counts.mail ?? 0,
  unread_count: 0,
  file_count: counts.files ?? 0,
  note_count: counts.notes ?? 0,
  show_in_sidebar,
  created_at: "",
  updated_at: "",
});

vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({
    data: {
      tags: [
        tag("t1", "Work", { mail: 3 }),
        tag("t2", "Receipt", { files: 12 }),
        tag("t3", "Invoice", { files: 2, mail: 1 }),
        tag("t4", "Ideas", { notes: 5 }),
        tag("t5", "Fresh", {}),
        tag("t6", "Old", { mail: 9 }, false),
      ],
    },
    isLoading: false,
  }),
  useCreateTag: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteTag: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/useTagJobs", () => ({
  useTagJobs: () => ({ data: { jobs: [] } }),
  runningJob: () => undefined,
}));

const NAMES = /^(Work|Receipt|Invoice|Ideas|Fresh|Old)$/;
const labels = () =>
  screen
    .getAllByRole("button")
    .map((b) => b.textContent?.trim() ?? "")
    .filter((s) => NAMES.test(s));

describe("sidebar tags by where they are used", () => {
  beforeEach(() => {
    localStorage.clear();
    useUiStore.setState({ activeTagId: null, viewMode: "mail", settingsTab: "" });
  });

  it("lists tags on messages and new tags, not those only on files or notes", () => {
    render(<TagSection />);
    expect(labels()).toEqual(["Fresh", "Invoice", "Work"]);
  });

  it("shows the others, and the hidden ones, under Show all tags", () => {
    render(<TagSection />);
    fireEvent.click(screen.getByRole("button", { name: "Show all tags (3 hidden)…" }));
    expect(labels()).toEqual(["Fresh", "Ideas", "Invoice", "Old", "Receipt", "Work"]);
  });

  it("keeps the tag being viewed", () => {
    useUiStore.setState({ activeTagId: "t2" });
    render(<TagSection />);
    expect(labels()).toContain("Receipt");
  });
});
