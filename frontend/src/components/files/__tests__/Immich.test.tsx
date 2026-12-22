import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useComposeStore } from "@/stores/useComposeStore";
import { immichAsset, requests, stubFilesServer } from "@/test/filesServer";
import { AttachFromFilesDialog } from "../AttachFromFilesDialog";
import { FilesSidebar } from "../FilesSidebar";
import { ImmichView } from "../ImmichView";
import { SaveToFilesDialog } from "../SaveToFilesDialog";
import { ImmichCard } from "@/components/settings/accounts/ImmichCard";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => "t"), dismiss: vi.fn() } }));

const attachShared = vi.fn(async (files: File[]) => void files);
vi.mock("@/hooks/useShareLaunch", () => ({ attachSharedFiles: (files: File[]) => attachShared(files) }));

function renderQ(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const BEACH = "c4e997f9-d8df-49de-996f-28e9e108c41e";
const CLIP = "d0c9946f-49e1-4a25-aac9-f96b687c068d";
const ASSETS = [
  immichAsset({ id: BEACH, filename: "beach.jpg" }),
  immichAsset({ id: CLIP, filename: "clip.mp4", media: "video", content_type: "video/mp4", file_type: "other", size: 90 * 1024 * 1024 }),
];
const ALBUMS = [{ id: "1d5591ba-d99e-4ba9-ab46-eb1ae474cc84", name: "Summer trip", count: 3, cover: BEACH, shared: false, start: null, end: 1765000000, updated: 1765000000 }];

beforeEach(() => {
  useAuthStore.setState({ accounts: [{ id: "a1", email: "alice@example.com", imapHost: "imap", smtpHost: "smtp" }], activeAccountId: "a1" });
  useComposeStore.setState({ isOpen: false });
  attachShared.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("Immich in Files", () => {
  it("shows the place in the sidebar only once a server is connected", async () => {
    stubFilesServer({ immich: { assets: ASSETS } });
    const onPlace = vi.fn();
    renderQ(<FilesSidebar place={{ kind: "folder", id: null }} openPath={[]} onPlace={onPlace} />);
    fireEvent.click(await screen.findByRole("button", { name: "Immich" }));
    expect(onPlace).toHaveBeenCalledWith({ kind: "immich" });
  });

  it("has no place without a connected server", async () => {
    const { fetchMock } = stubFilesServer({ capabilities: ["files", "immich"] });
    renderQ(<FilesSidebar place={{ kind: "folder", id: null }} openPath={[]} onPlace={vi.fn()} />);
    await waitFor(() => expect(requests(fetchMock, "GET", "/files/sources/immich/account").length).toBe(1));
    expect(screen.queryByRole("button", { name: "Immich" })).toBeNull();
  });

  it("lists the timeline with thumbnails through Rave, and albums", async () => {
    const { fetchMock } = stubFilesServer({ immich: { assets: ASSETS, albums: ALBUMS } });
    renderQ(<ImmichView isMobile={false} query="" />);
    const tiles = await screen.findAllByTestId("place-tile");
    expect(tiles.map((t) => t.getAttribute("title"))).toEqual(["beach.jpg", "clip.mp4"]);
    await waitFor(() => expect(screen.getAllByTestId("file-thumb").length).toBeGreaterThan(0));
    const src = screen.getAllByTestId("file-thumb")[0].getAttribute("data-src");
    expect(src).toContain(`/files/sources/immich/assets/${BEACH}/thumb?size=thumbnail&v=th1`);
    fireEvent.click(screen.getByRole("button", { name: "Albums" }));
    fireEvent.click(await screen.findByRole("button", { name: "Summer trip" }));
    await waitFor(() => expect(requests(fetchMock, "GET", "/files/sources/immich/assets").some((r) => r.url.includes("album=1d5591ba"))).toBe(true));
  });

  it("searches with the Files search box and says how", async () => {
    const { fetchMock } = stubFilesServer({ immich: { assets: ASSETS } });
    renderQ(<ImmichView isMobile={false} query="beach" />);
    expect(await screen.findByText("Smart search")).toBeTruthy();
    expect(requests(fetchMock, "GET", "/files/sources/immich/assets")[0].url).toContain("q=beach");
  });

  it("puts a photo on a new mail, and on the open draft", async () => {
    const { fetchMock } = stubFilesServer({ immich: { assets: ASSETS } });
    renderQ(<ImmichView isMobile={false} query="" />);
    const tile = (await screen.findAllByTestId("place-tile"))[0];
    fireEvent.pointerDown(within(tile).getByRole("button", { name: "Actions for beach.jpg" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send by mail" }));
    await waitFor(() => expect(attachShared).toHaveBeenCalledTimes(1));
    expect(attachShared.mock.calls[0][0][0].name).toBe("beach.jpg");
    expect(useComposeStore.getState().isOpen).toBe(true);
    expect(requests(fetchMock, "GET", `/files/sources/immich/assets/${BEACH}/original`)).toHaveLength(1);
    // With the draft open, "Attach to the open draft" is offered too.
    fireEvent.pointerDown(within(tile).getByRole("button", { name: "Actions for beach.jpg" }), { button: 0, ctrlKey: false });
    expect(await screen.findByRole("menuitem", { name: "Attach to the open draft" })).toBeTruthy();
    // A video over the attachment limit cannot go on a mail.
    const clip = screen.getAllByTestId("place-tile")[1];
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.pointerDown(within(clip).getByRole("button", { name: "Actions for clip.mp4" }), { button: 0, ctrlKey: false });
    await screen.findByRole("menuitem", { name: "Save to Files" });
    expect(screen.queryByRole("menuitem", { name: "Send by mail" })).toBeNull();
  });

  it("is browse only with a key that cannot download", async () => {
    stubFilesServer({ immich: { assets: ASSETS, account: { can_download: false, can_albums: false } } });
    renderQ(<ImmichView isMobile={false} query="" />);
    expect(await screen.findByText(/Browse only/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Albums" })).toBeNull();
    const tile = (await screen.findAllByTestId("place-tile"))[0];
    fireEvent.pointerDown(within(tile).getByRole("button", { name: "Actions for beach.jpg" }), { button: 0, ctrlKey: false });
    await screen.findByRole("menuitem", { name: "Preview" });
    expect(screen.queryByRole("menuitem", { name: "Save to Files" })).toBeNull();
  });

  it("saves a copy (also edited) to Saved from Immich", async () => {
    const { fetchMock } = stubFilesServer({ immich: { assets: ASSETS } });
    const done = vi.fn();
    renderQ(<SaveToFilesDialog immich={{ assetId: BEACH, filename: "beach.jpg", imageOps: [{ op: "rotate_left" }], done }} onClose={vi.fn()} />);
    expect(await screen.findByText(/The photo in Immich is not changed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save to Saved from Immich" }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(true));
    const [req] = requests(fetchMock, "POST", "/files/sources/immich/save");
    expect(req.body).toEqual({ asset_id: BEACH, image_ops: [{ op: "rotate_left" }] });
  });

  it("offers an Immich tab in Attach from Files", async () => {
    stubFilesServer({ immich: { assets: ASSETS } });
    const onAttachImmich = vi.fn();
    renderQ(<AttachFromFilesDialog onAttach={vi.fn()} onAttachImmich={onAttachImmich} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Immich" }));
    fireEvent.click(await screen.findByRole("button", { name: "beach.jpg" }));
    expect((screen.getByRole("button", { name: "clip.mp4" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("attach-from-files-confirm"));
    expect(onAttachImmich.mock.calls[0][0].map((a: { id: string }) => a.id)).toEqual([BEACH]);
  });

  it("shows the key's permissions on the account card, and warns about a broad key", async () => {
    stubFilesServer({ immich: { assets: [] } });
    renderQ(
      <ImmichCard
        open
        onToggle={vi.fn()}
        account={{ host: "https://photos.example.com", key_name: "Rave", permissions: ["all"], can_download: true, can_albums: true, can_people: true, broad: true, version: "3.4.2", smart_search: true, connected_at: 1765000000 }}
      />,
    );
    expect(screen.getByTestId("row-name").textContent).toBe("Immich");
    expect(screen.getByTestId("row-identity").textContent).toBe("https://photos.example.com");
    expect(screen.getByTestId("row-status").textContent).toBe("Connected");
    expect(screen.getByRole("button", { name: "Open in Files" })).toBeTruthy();
    expect(screen.getByText("Immich 3.4.2")).toBeTruthy();
    expect(screen.getByText(/This key may do everything in Immich/)).toBeTruthy();
    expect(screen.queryByTestId("immich-problem")).toBeNull();
    expect(screen.getByText("People")).toBeTruthy();
    expect(screen.queryByTestId("immich-no-people")).toBeNull();
  });

  it("says on the account card when Immich no longer accepts the key", () => {
    stubFilesServer({ immich: { assets: [] } });
    renderQ(
      <ImmichCard
        open
        onToggle={vi.fn()}
        problem="key_rejected"
        account={{ host: "https://photos.example.com", key_name: "Rave", permissions: ["asset.read", "asset.view"], can_download: false, can_albums: false, can_people: false, broad: false, version: "3.4.2", smart_search: false, connected_at: 1765000000 }}
      />,
    );
    expect(screen.getByRole("alert").textContent).toMatch(/no longer accepts this API key/);
    expect(screen.getByTestId("row-status").textContent).toBe("Can't connect");
    expect(screen.getByTestId("row-status").getAttribute("data-tone")).toBe("broken");
    // The fix is the row's one action.
    expect(within(screen.getByTestId("row-actions")).getByRole("button", { name: "Change key" })).toBeTruthy();
    expect(screen.getByTestId("immich-no-people").textContent).toMatch(/person\.read/);
  });

  it("sends the user to Settings when the saved connection cannot be used", async () => {
    const { fetchMock } = stubFilesServer({ immich: { assets: ASSETS, problem: "address_refused" } });
    renderQ(<ImmichView isMobile={false} query="" />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Settings → Accounts/);
    expect(requests(fetchMock, "GET", "/files/sources/immich/assets")).toHaveLength(0);
  });

  describe("browsing", () => {
    const PERSON = "5b1e6a3c-2f4d-4e8a-9b7c-1a2b3c4d5e6f";
    const at = (y: number, m: number, d = 15) => new Date(y, m - 1, d, 12).getTime() / 1000;
    const OLD = [
      immichAsset({ id: BEACH, filename: "beach.jpg", date: at(2024, 5) }),
      immichAsset({ id: "e1d2c3b4-0000-4000-8000-000000000001", filename: "garden.jpg", date: at(2024, 5, 2) }),
      immichAsset({ id: "e1d2c3b4-0000-4000-8000-000000000002", filename: "snow.jpg", date: at(2019, 1) }),
    ];
    const PEOPLE = [
      { id: PERSON, name: "Alex", favorite: true, version: "v1", in: [BEACH, "e1d2c3b4-0000-4000-8000-000000000002"] },
      { id: "6c2f7b4d-3a5e-4f9b-8c8d-2b3c4d5e6f70", name: "", favorite: false, version: "v1", in: [] },
    ];

    it("shows the months in the Files place and jumps to one", async () => {
      const { fetchMock } = stubFilesServer({ immich: { assets: OLD } });
      renderQ(<ImmichView isMobile={false} query="" />);
      await screen.findAllByTestId("place-tile");
      expect(screen.getAllByTestId("immich-month").map((h) => h.textContent)).toEqual(["May 2024", "January 2019"]);
      const jump = (await screen.findByRole("combobox", { name: "Jump to month" })) as HTMLSelectElement;
      await waitFor(() => expect(jump.options.length).toBe(3));
      expect([...jump.options].map((o) => o.textContent)).toEqual(["Newest", "May 2024 · 2", "January 2019 · 1"]);
      fireEvent.change(jump, { target: { value: "2019-01" } });
      await waitFor(() => expect(screen.getAllByTestId("place-tile").map((t) => t.getAttribute("title"))).toEqual(["snow.jpg"]));
      const last = requests(fetchMock, "GET", "/files/sources/immich/assets").at(-1)!;
      expect(new URL(last.url, "http://x").searchParams.get("before")).toBe(String(new Date(2019, 1, 1).getTime() / 1000));
      expect(screen.getByTestId("immich-filter-chips").textContent).toMatch(/Up to January 2019/);
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      await waitFor(() => expect(screen.getAllByTestId("place-tile")).toHaveLength(3));
    });

    it("shows the months in a picker and keeps to the dates chosen", async () => {
      const { fetchMock } = stubFilesServer({ immich: { assets: OLD } });
      renderQ(<AttachFromFilesDialog onAttach={vi.fn()} onAttachImmich={vi.fn()} onClose={vi.fn()} tab="immich" />);
      await screen.findByRole("button", { name: "beach.jpg" });
      expect(screen.getAllByTestId("immich-month").map((h) => h.textContent)).toEqual(["May 2024", "January 2019"]);
      fireEvent.click(screen.getByTestId("immich-dates-button"));
      fireEvent.change(await screen.findByLabelText("From"), { target: { value: "2024-05-10" } });
      await waitFor(() => expect(screen.queryByRole("button", { name: "snow.jpg" })).toBeNull());
      expect(screen.queryByRole("button", { name: "garden.jpg" })).toBeNull();
      expect(screen.getByRole("button", { name: "beach.jpg" })).toBeTruthy();
      const p = new URL(requests(fetchMock, "GET", "/files/sources/immich/assets").at(-1)!.url, "http://x").searchParams;
      expect(p.get("after")).toBe(String(new Date(2024, 4, 10).getTime() / 1000));
      expect(p.get("type")).toBeNull();
    });

    it("filters by people together with the search and a month in a picker", async () => {
      const { fetchMock } = stubFilesServer({ immich: { assets: OLD, people: PEOPLE } });
      renderQ(<AttachFromFilesDialog onAttach={vi.fn()} onAttachImmich={vi.fn()} onClose={vi.fn()} tab="immich" />);
      await screen.findByRole("button", { name: "beach.jpg" });
      expect(screen.getAllByTestId("immich-month").map((h) => h.textContent)).toEqual(["May 2024", "January 2019"]);
      fireEvent.click(screen.getByTestId("immich-people-button"));
      fireEvent.click(await screen.findByRole("checkbox", { name: /Alex/ }));
      expect(screen.getByRole("checkbox", { name: /Unnamed person/ })).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole("button", { name: "garden.jpg" })).toBeNull());
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      fireEvent.change(screen.getByRole("combobox", { name: "Jump to month" }), { target: { value: "2019-01" } });
      fireEvent.change(screen.getByRole("searchbox", { name: "Search Immich" }), { target: { value: "snow" } });
      await waitFor(() => {
        const p = new URL(requests(fetchMock, "GET", "/files/sources/immich/assets").at(-1)!.url, "http://x").searchParams;
        expect([p.get("q"), p.get("people"), p.get("before")]).toEqual(["snow", PERSON, String(new Date(2019, 1, 1).getTime() / 1000)]);
      });
      expect(await screen.findByRole("button", { name: "snow.jpg" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Remove Alex" })).toBeTruthy();
      // The months of one person come from Immich's buckets for them.
      expect(requests(fetchMock, "GET", "/files/sources/immich/timeline").some((r) => r.url.includes(`person=${PERSON}`))).toBe(true);
    });

    it("has albums in the pickers", async () => {
      const { fetchMock } = stubFilesServer({ immich: { assets: ASSETS, albums: ALBUMS } });
      renderQ(<AttachFromFilesDialog onAttach={vi.fn()} onAttachImmich={vi.fn()} onClose={vi.fn()} tab="immich" mode="insertImages" />);
      fireEvent.click(await screen.findByRole("button", { name: "Albums" }));
      fireEvent.click(await screen.findByRole("button", { name: "Summer trip" }));
      await waitFor(() => expect(requests(fetchMock, "GET", "/files/sources/immich/assets").some((r) => r.url.includes("album=1d5591ba"))).toBe(true));
      expect(await screen.findByRole("button", { name: "beach.jpg" })).toBeTruthy();
      // Back to the albums from the album.
      fireEvent.click(screen.getByRole("button", { name: "Summer trip" }));
      expect(await screen.findByRole("list", { name: "Albums" })).toBeTruthy();
    });

    it("says the key lacks person.read instead of filtering by people", async () => {
      stubFilesServer({ immich: { assets: ASSETS, account: { can_people: false } } });
      renderQ(<ImmichView isMobile={false} query="" />);
      const people = await screen.findByRole("button", { name: /People: The API key lacks person\.read/ });
      expect((people as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
