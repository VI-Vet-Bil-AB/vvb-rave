import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FilesSettings } from "../FilesSettings";
import type { FilesSettings as Settings, SearchableJob } from "@/types/files";

const { state, mutate, start, choose } = vi.hoisted(() => ({
  state: { data: undefined as Settings | undefined, jobs: [] as SearchableJob[] },
  mutate: vi.fn(),
  start: vi.fn(),
  choose: vi.fn(),
}));

vi.mock("@/hooks/useFiles", () => ({
  useFilesSettings: () => ({ data: state.data }),
  useUpdateFilesSettings: () => ({ mutate, isPending: false }),
}));
vi.mock("@/hooks/useSearchable", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useSearchableJobs: () => ({ data: { jobs: state.jobs, ocr: true } }),
    useStartSearchable: () => ({ mutate: start, isPending: false }),
    useStopSearchable: idle,
    useResumeSearchable: idle,
    useDismissSearchable: idle,
    useSearchableCheck: () => ({ candidates: new Set(), rereadable: new Set() }),
    useReadAgain: idle,
    searchablePercent: () => 50,
  };
});
vi.mock("@/components/ui/AlertDialog", () => ({ choose, AlertDialog: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("FilesSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.data = undefined;
    state.jobs = [];
  });

  it("waits for the settings before the switch can be used", () => {
    render(<FilesSettings />);
    const toggle = screen.getByRole("switch", { name: "Make scans searchable" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
  });

  it("is off by default and turns on and off", () => {
    state.data = { searchable_pdf: false, ocr: true };
    const { rerender } = render(<FilesSettings />);
    const toggle = screen.getByRole("switch", { name: "Make scans searchable" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/receipt\.jpg becomes receipt\.pdf/)).toBeTruthy();
    fireEvent.click(toggle);
    expect(mutate).toHaveBeenCalledWith({ searchable_pdf: true }, expect.anything());

    state.data = { searchable_pdf: true, ocr: true };
    rerender(<FilesSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Make scans searchable" }));
    expect(mutate).toHaveBeenLastCalledWith({ searchable_pdf: false }, expect.anything());
  });

  it("says when the server has no OCR", () => {
    state.data = { searchable_pdf: false, ocr: false };
    render(<FilesSettings />);
    expect(screen.getByText(/OCR\), which is off on this server/)).toBeTruthy();
  });

  it("puts the row where the settings search scrolls to", () => {
    state.data = { searchable_pdf: false, ocr: true };
    const { container } = render(<FilesSettings />);
    expect(container.querySelector("#setting-searchable-pdf")).toBeTruthy();
  });

  it("asks once, when turned on, whether to make the existing scans searchable too", async () => {
    state.data = { searchable_pdf: false, ocr: true };
    mutate.mockImplementation((_body, opts) => opts.onSuccess?.());
    choose.mockResolvedValueOnce(true);
    const first = render(<FilesSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Make scans searchable" }));
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
    expect(choose.mock.calls[0][0]).toMatchObject({ title: "Also make existing scans searchable?", cancelLabel: "Not now", choices: [{ value: true, label: "Make existing scans searchable" }] });
    await waitFor(() => expect(start).toHaveBeenCalledWith({ kind: "all" }, expect.anything()));

    // Skipped: nothing started; turned off: not asked.
    start.mockClear();
    choose.mockClear();
    choose.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("switch", { name: "Make scans searchable" }));
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(start).not.toHaveBeenCalled();
    first.unmount();
    state.data = { searchable_pdf: true, ocr: true };
    choose.mockClear();
    render(<FilesSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Make scans searchable" }));
    expect(mutate).toHaveBeenLastCalledWith({ searchable_pdf: false }, expect.anything());
    expect(choose).not.toHaveBeenCalled();
  });

  it("makes the existing scans searchable from its own row, and shows the job", () => {
    state.data = { searchable_pdf: true, ocr: true };
    const { container, rerender } = render(<FilesSettings />);
    expect(container.querySelector("#setting-searchable-existing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(start).toHaveBeenCalledWith({ kind: "all" }, expect.anything());
    state.jobs = [
      {
        id: "j1",
        state: "running",
        scope: { kind: "all" },
        title: "",
        total: 40,
        done: 12,
        counts: { made: 10, already_text: 2, not_readable: 0, quota_full: 0, too_large: 0, failed: 0 },
        current: "scan.pdf",
        error: null,
        cancel_requested: false,
        created_at: "2026-12-22T10:00:00Z",
        finished_at: null,
      },
    ];
    rerender(<FilesSettings />);
    expect(screen.getByText("Making scans searchable: 12 of 40")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
