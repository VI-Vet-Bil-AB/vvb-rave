import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FilesSettings } from "../FilesSettings";
import type { FilesSettings as Settings } from "@/types/files";

const { state, mutate } = vi.hoisted(() => ({
  state: { data: undefined as Settings | undefined },
  mutate: vi.fn(),
}));

vi.mock("@/hooks/useFiles", () => ({
  useFilesSettings: () => ({ data: state.data }),
  useUpdateFilesSettings: () => ({ mutate, isPending: false }),
}));
// Document fields have tests of their own (DocumentFieldsSettings.test.tsx).
vi.mock("../DocumentFieldsSettings", () => ({ DocumentFieldsSettings: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("FilesSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.data = undefined;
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
});
