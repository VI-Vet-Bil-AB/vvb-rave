import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/lib/apiErrors";
import type { FileEntry } from "@/types/files";
import { RetentionMark, RetentionSection } from "../FolderRetention";

const h = vi.hoisted(() => ({ put: vi.fn(), reauth: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn() }));

vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), apiPut: h.put }));
vi.mock("@/hooks/useReauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useReauth")>()),
  reauthenticateSecurity: h.reauth,
}));
vi.mock("@/hooks/useMfa", () => ({ useMfaStatus: () => ({ data: { totp_enabled: false, passkey_count: 0, second_factor_count: 0 } }) }));
vi.mock("sonner", () => ({ toast: { success: h.toastSuccess, error: h.toastError, info: vi.fn() } }));

function entry(over: Partial<FileEntry> = {}): FileEntry {
  return {
    id: 5,
    parent_id: null,
    kind: "folder",
    name: "Bookkeeping",
    file_type: "folder",
    mime: "",
    size: 0,
    created_at: 1_770_000_000,
    modified_at: 1_770_000_000,
    trashed_at: null,
    current_version_id: null,
    etag: null,
    tags: [],
    ...over,
  } as FileEntry;
}

function show(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("folder retention lock", () => {
  beforeEach(() => {
    for (const f of Object.values(h)) f.mockReset();
  });

  it("sets a lock on a folder without one", async () => {
    h.put.mockResolvedValue({ folder_id: 5, years: 7, set_at: 1 });
    show(<RetentionSection file={entry()} />);
    expect(screen.getByText("No retention lock")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep files…" }));
    fireEvent.click(screen.getByLabelText("Keep files for a number of years"));
    fireEvent.change(screen.getByLabelText("Years (1 to 30)"), { target: { value: "7" } });
    expect(screen.queryByTestId("retention-shorter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.put).toHaveBeenCalledWith("/files/5/retention", { years: 7 }));
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalledWith("Bookkeeping keeps its files for 7 years"));
  });

  it("asks for the password again before a lock is turned off", async () => {
    h.put.mockRejectedValueOnce(new ApiRequestError({ code: "REAUTH_REQUIRED", message: "Enter your password again", status: 401 })).mockResolvedValueOnce({ folder_id: 5, years: null, set_at: null });
    h.reauth.mockResolvedValue(undefined);
    show(<RetentionSection file={entry({ retention_years: 7 })} />);
    expect(screen.getByText("Keeps files for 7 years")).toBeTruthy();
    expect(screen.getByText(/can't be deleted or moved out of the folder/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect((screen.getByLabelText("Years (1 to 30)") as HTMLInputElement).value).toBe("7");
    fireEvent.change(screen.getByLabelText("Years (1 to 30)"), { target: { value: "3" } });
    expect(screen.getByTestId("retention-shorter")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("No retention lock"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // The server wants the password: the prompt opens, then the call is made again.
    const password = await screen.findByLabelText(/password/i);
    fireEvent.change(password, { target: { value: "secret" } });
    fireEvent.submit(password.closest("form")!);
    await waitFor(() => expect(h.reauth).toHaveBeenCalled());
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(2));
    expect(h.put).toHaveBeenLastCalledWith("/files/5/retention", { years: null });
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalledWith("Retention lock on Bookkeeping turned off"));
  });

  it("says until when a held file is kept, and marks locked folders in the list", () => {
    const until = Date.UTC(2034, 0, 1) / 1000;
    show(<RetentionSection file={entry({ kind: "file", file_type: "pdf", name: "receipt.pdf", held_until: until })} />);
    expect(screen.getByTestId("file-held-until").textContent).toMatch(/Kept by a retention lock until .*2034/);
    show(<RetentionMark item={entry({ retention_years: 10 })} />);
    expect(screen.getByLabelText("Keeps files for 10 years")).toBeTruthy();
  });

  it("shows nothing for a file nothing holds", () => {
    const { container } = show(<RetentionSection file={entry({ kind: "file", file_type: "pdf" })} />);
    expect(container.textContent).toBe("");
  });
});
