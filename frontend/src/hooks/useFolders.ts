"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/api";
import { useWsStatus } from "@/lib/ws-context";
import { fallbackPoll } from "@/lib/liveUpdates";
import { resolveFolderId } from "@/lib/folders";
import { useUiStore } from "@/stores/useUiStore";
import type { FoldersResponse } from "@/types/folder";
import type { MessagesResponse } from "@/types/message";

const PREVIEW_PER_PAGE = 20;

/**
 * Folder previews (each folder's newest threads) only fill the message lists
 * on the first load; asking for them on every refresh cost the server over a
 * second on a large mailbox.
 */
let previewsLoaded = false;

export function useFolders() {
  const queryClient = useQueryClient();
  const { status } = useWsStatus();
  return useQuery({
    queryKey: ["folders"],
    queryFn: async () => {
      const before = queryClient.getQueryData<FoldersResponse>(["folders"]);
      const asked = Date.now();
      const data = await apiGet<FoldersResponse>(previewsLoaded ? "/folders?previews=false" : "/folders");
      previewsLoaded = true;
      reloadListsOfChangedFolders(queryClient, before, data, asked);
      // Seed each folder's message cache with the preview data so clicking a
      // folder shows content immediately without a separate round trip. The
      // previews are conversations: not used when the list shows every message.
      const seed = useUiStore.getState().conversationView;
      for (const folder of seed ? data.folders : []) {
        if (folder.recent_messages.length === 0) continue;
        queryClient.setQueryData<InfiniteData<MessagesResponse>>(
          ["messages", folder.name],
          (existing) => {
            // Don't touch a cache entry that's already been populated by a
            // real messages fetch (which may have fresher or more data).
            // Return undefined, not `existing`: setQueryData always records
            // a write, which would clear an invalidation (e.g. from a
            // FolderStateChanged event for new mail) and mark the old list
            // fresh for staleTime, so opening the folder would show it
            // without refetching. Undefined makes setQueryData a no-op.
            if (existing) return undefined;
            return {
              pages: [
                {
                  messages: folder.recent_messages,
                  // The list counts conversations; the folder, messages.
                  total_count: folder.thread_total ?? folder.total_count,
                  page: 0,
                  per_page: PREVIEW_PER_PAGE,
                  syncing: false,
                  folder_unread: folder.unread_count,
                },
              ],
              pageParams: [0],
            };
          },
        );
      }
      return data;
    },
    refetchInterval: fallbackPoll(status, 30_000),
  });
}

/**
 * The lists of each folder whose counts changed since the folder list was
 * last read load again (the open one at once, the others when next shown).
 * The folder list and the message lists are refreshed apart: by separate
 * WebSocket events, and without a socket by separate polls (this list every
 * 30 s, the lists every FALLBACK_POLL_MS). New mail a server-side rule filed
 * into the open folder showed in its count while the list kept the old rows
 * until its own refresh. Lists loaded since the folder list was asked for
 * (`asked`, ms) read the same cache or a newer one and are left alone, so the
 * WebSocket's own reload of the list is not repeated. Not while a mutation
 * runs: its optimistic counts and rows are newer than the server's.
 */
export function reloadListsOfChangedFolders(
  queryClient: QueryClient,
  before: FoldersResponse | undefined,
  after: FoldersResponse,
  asked: number,
): void {
  if (!before || queryClient.isMutating() > 0) return;
  const old = new Map(before.folders.map((f) => [f.name, f]));
  for (const f of after.folders) {
    const was = old.get(f.name);
    if (!was || (was.unread_count === f.unread_count && was.total_count === f.total_count)) continue;
    void queryClient.invalidateQueries({
      queryKey: ["messages", f.name],
      predicate: (q) => q.state.dataUpdatedAt <= asked,
    });
  }
}

export function useCreateFolder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name }: { name: string }) =>
      apiPost("/folders", { name }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["folders"] }),
  });
}

export function useRenameFolder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, newName }: { name: string; newName: string }) =>
      apiPatch(`/folders/${encodeURIComponent(resolveFolderId(queryClient, name))}`, { new_name: newName }),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["folders"] }),
      queryClient.invalidateQueries({ queryKey: ["display-preferences"] }),
    ]),
  });
}

export function useDeleteFolder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name }: { name: string }) =>
      apiDelete(`/folders/${encodeURIComponent(resolveFolderId(queryClient, name))}`),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["folders"] }),
      queryClient.invalidateQueries({ queryKey: ["display-preferences"] }),
    ]),
  });
}

/** Key of the mutation emptying `folder` (to show it pending elsewhere, `useIsMutating`). */
export const emptyFolderKey = (folder: string) => ["emptyFolder", folder];

/** Delete everything in the trash or spam folder for good (`POST /folders/{id}/empty`). */
export function useEmptyFolder(folder: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: emptyFolderKey(folder),
    mutationFn: () =>
      apiPost<{ deleted: number }>(`/folders/${encodeURIComponent(resolveFolderId(queryClient, folder))}/empty`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages", folder] });
      queryClient.invalidateQueries({ queryKey: ["folders"] });
    },
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ folder }: { folder: string }) =>
      apiPost(`/folders/${encodeURIComponent(resolveFolderId(queryClient, folder))}/mark-all-read`, {}),
    onSuccess: (_data, { folder }) => {
      queryClient.invalidateQueries({ queryKey: ["messages", folder] });
      queryClient.invalidateQueries({ queryKey: ["folders"] });
      // The tags' unread counts.
      queryClient.invalidateQueries({ queryKey: ["tags"] });
    },
  });
}
