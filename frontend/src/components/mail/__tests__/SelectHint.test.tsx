import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useUiStore } from "@/stores/useUiStore";
import { SelectHint, useSelectHintSync } from "../SelectHint";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: api.get,
  apiPut: api.put,
}));
vi.mock("@/hooks/usePgp", () => ({ useServerCapability: () => false }));
const mobile = vi.hoisted(() => ({ value: true }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => mobile.value }));

/** The user's settings on the server: only what the hint reads. */
let saved: { hint_select_seen?: boolean };

/** What the app has mounted: the settings loader's part and the list's hint. */
function Harness({ show }: { show: boolean }) {
  const { data } = useDisplayPreferences();
  useSelectHintSync(data?.hint_select_seen);
  return <SelectHint show={show} />;
}

function mount(show = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <Harness show={show} />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

describe("SelectHint (issue #166)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mobile.value = true;
    saved = { hint_select_seen: false };
    api.get.mockImplementation(async (path: string) => {
      if (path === "/settings/display") return { ...saved };
      throw new Error(`unexpected ${path}`);
    });
    api.put.mockImplementation(async (_path: string, body: { hint_select_seen?: boolean }) => {
      saved = { ...saved, ...body };
      return { ...saved };
    });
    act(() => useUiStore.setState({ selectHintSeen: null, selectedMessageUids: [], bulkSelectMode: false, longPress: "menu" }));
  });

  it("shows once on a phone with rows, pointing at the circle", async () => {
    mount();
    const hint = await screen.findByTestId("select-hint");
    expect(hint.textContent).toContain("Tap the circle to select");
    expect(hint.getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(document.body);
  });

  it("mentions press and hold when a long press selects", async () => {
    act(() => useUiStore.setState({ longPress: "select" }));
    mount();
    expect((await screen.findByTestId("select-hint")).textContent).toContain("Tap the circle or press and hold to select");
  });

  it("is not shown on wider layouts, without rows or before the settings are in", async () => {
    mobile.value = false;
    const { unmount } = mount();
    await settle();
    expect(screen.queryByTestId("select-hint")).toBeNull();
    unmount();

    mobile.value = true;
    const noRows = mount(false);
    await settle();
    expect(screen.queryByTestId("select-hint")).toBeNull();
    noRows.unmount();

    api.get.mockImplementation(() => new Promise(() => {}));
    act(() => useUiStore.setState({ selectHintSeen: null }));
    mount();
    await settle();
    expect(screen.queryByTestId("select-hint")).toBeNull();
  });

  it("is not shown once seen", async () => {
    saved = { hint_select_seen: true };
    mount();
    await settle();
    expect(screen.queryByTestId("select-hint")).toBeNull();
    expect(api.put).not.toHaveBeenCalled();
  });

  it("goes for good with ×, saved with the user's settings", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Hide this tip" }));
    expect(screen.queryByTestId("select-hint")).toBeNull();
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/settings/display", { hint_select_seen: true }));
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(saved.hint_select_seen).toBe(true);
  });

  it("goes for good after the first selection", async () => {
    mount();
    await screen.findByTestId("select-hint");
    act(() => useUiStore.setState({ selectedMessageUids: [7], bulkSelectMode: true }));
    expect(screen.queryByTestId("select-hint")).toBeNull();
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/settings/display", { hint_select_seen: true }));

    act(() => useUiStore.setState({ selectedMessageUids: [], bulkSelectMode: false }));
    await settle();
    expect(screen.queryByTestId("select-hint")).toBeNull();
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it("stays away on the next visit (another device) once saved", async () => {
    const first = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Hide this tip" }));
    await waitFor(() => expect(saved.hint_select_seen).toBe(true));
    first.unmount();

    act(() => useUiStore.setState({ selectHintSeen: null }));
    mount();
    await settle();
    expect(screen.queryByTestId("select-hint")).toBeNull();
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it("a selection on a wider layout does not count", async () => {
    mobile.value = false;
    mount();
    await settle();
    act(() => useUiStore.setState({ selectedMessageUids: [7], bulkSelectMode: true }));
    await settle();
    expect(api.put).not.toHaveBeenCalled();
    expect(useUiStore.getState().selectHintSeen).toBe(false);
  });
});
