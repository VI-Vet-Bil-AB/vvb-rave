"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiLinkUrl, apiPost } from "@/lib/api";
import type { FileUrls } from "@/components/files/FilePreview";
import { sharedContentUrl } from "@/hooks/useFileSharing";
import type { GuestDetails, GuestFilters, GuestItemsResponse, GuestSearch, GuestSearchResponse, GuestSession, GuestSort, ZipCheck } from "@/types/guestShare";

/*
 * Inside a share as its recipient sees it (backend routes/files_guest.rs):
 * the list, details, search, zips and previews of people outside Rave's
 * page, and their signed-in browsers.
 */

const base = (share: string) => `/files/shared-with-me/${encodeURIComponent(share)}`;

export function useGuestItems(share: string, folder: number | null, sort: GuestSort, order: "asc" | "desc") {
  const params = new URLSearchParams({ sort });
  if (folder !== null) params.set("folder", String(folder));
  if (order === "desc") params.set("desc", "1");
  return useQuery({
    queryKey: ["files", "shared-with-me", share, folder, "items", sort, order],
    queryFn: ({ signal }) => apiGet<GuestItemsResponse>(`${base(share)}/items?${params}`, signal),
  });
}

export function useGuestDetails(share: string, file: number | null) {
  return useQuery({
    queryKey: ["files", "shared-with-me", share, "details", file],
    queryFn: ({ signal }) => apiGet<GuestDetails>(`${base(share)}/details?file=${file}`, signal),
    enabled: file !== null,
  });
}

/** Whether a search asks for anything (words or a filter). */
export function searching(s: GuestSearch): boolean {
  return Object.values(s).some((v) => v.trim() !== "");
}

export function useGuestSearch(share: string, s: GuestSearch, sort: GuestSort | null, order: "asc" | "desc") {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(s)) if (v.trim()) params.set(k, v.trim());
  if (sort) params.set("sort", sort);
  if (sort && order === "desc") params.set("desc", "1");
  return useQuery({
    queryKey: ["files", "shared-with-me", share, "search", params.toString()],
    queryFn: ({ signal }) => apiGet<GuestSearchResponse>(`${base(share)}/search?${params}`, signal),
    enabled: searching(s),
  });
}

export function useGuestFilters(share: string) {
  return useQuery({
    queryKey: ["files", "shared-with-me", share, "filters"],
    queryFn: ({ signal }) => apiGet<GuestFilters>(`${base(share)}/filters`, signal),
  });
}

/** The file for the preview (the whole file: noted as a download all the same). */
export function guestViewUrl(share: string, file: number, etag?: string): string {
  return apiLinkUrl(`${base(share)}/content?file=${file}&view=1${etag ? `&v=${encodeURIComponent(etag)}` : ""}`);
}

export function guestPreviewPdfUrl(share: string, file: number): string {
  return apiLinkUrl(`${base(share)}/preview.pdf?file=${file}`);
}

export function guestPreviewJpgUrl(share: string, file: number): string {
  return apiLinkUrl(`${base(share)}/preview.jpg?file=${file}`);
}

export function guestVideoUrl(share: string, file: number): string {
  return apiLinkUrl(`${base(share)}/video.mp4?file=${file}`);
}

export function guestThumbUrl(share: string, file: { id: number; etag: string }): string {
  return apiLinkUrl(`${base(share)}/thumb?file=${file.id}&v=${encodeURIComponent(file.etag)}`);
}

/** A share's files for the Files viewer, the preview pane and the thumbnails. */
export function guestFileUrls(share: string): FileUrls {
  return {
    view: (f) => guestViewUrl(share, f.id, f.etag),
    download: (f) => sharedContentUrl(share, f.id),
    officePdf: (f) => guestPreviewPdfUrl(share, f.id),
    heicJpg: (f) => guestPreviewJpgUrl(share, f.id),
    video: (f) => guestVideoUrl(share, f.id),
    thumb: (f) => guestThumbUrl(share, f),
  };
}

/** Where the text of a share's file is (the *Text* section of its details). */
export function guestTextPath(share: string, file: number): string {
  return `${base(share)}/text?file=${file}`;
}

/** The payment details found in a file of the share (only while it shows document fields). */
export function guestPaymentPath(share: string, file: number): string {
  return `${base(share)}/payment?file=${file}`;
}

/** A zip of the picked items (`files`), or of a folder. */
export function guestZipPath(share: string, pick: { files: number[] } | { folder: number | null }): string {
  if ("files" in pick) return `${base(share)}/zip?files=${pick.files.join(",")}`;
  return `${base(share)}/zip${pick.folder !== null ? `?folder=${pick.folder}` : ""}`;
}

/** What the zip would hold (refused when too large), before it is downloaded. */
export function checkGuestZip(path: string): Promise<ZipCheck> {
  return apiGet<ZipCheck>(`${path}${path.includes("?") ? "&" : "?"}check=1`);
}

export function guestZipUrl(path: string): string {
  return apiLinkUrl(path);
}

export function useGuestSessions() {
  return useQuery({
    queryKey: ["external", "sessions"],
    queryFn: ({ signal }) => apiGet<{ sessions: GuestSession[] }>("/external/sessions", signal).then((r) => r.sessions),
  });
}

export function useEndGuestSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/external/sessions/${encodeURIComponent(id)}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["external", "sessions"] }),
  });
}

/** Every other browser signs out; this one gets a new session (`onRenewed` reloads the account). */
export function useEndOtherGuestSessions() {
  return useMutation({
    mutationFn: () => apiPost("/external/sessions/sign-out-others", {}),
  });
}
