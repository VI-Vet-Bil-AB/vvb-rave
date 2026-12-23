"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { useServerCapability } from "@/hooks/usePgp";
import type { AdminPerson, GuestMe, InviteResponse, PeopleResponse, Person, ShareMarks } from "@/types/externalPeople";
import type { SharedEntry } from "@/types/files";

/*
 * People outside Rave (FILES_EXTERNAL_USERS, backend routes/files_external.rs):
 * the inviter's list and actions, the recipient's marks in a share, and the
 * administrators' list.
 */

/** The password a person outside Rave chooses (backend `files::external::MIN_PASSWORD`). */
export const MIN_GUEST_PASSWORD = 10;

/** Sharing with people outside Rave is on (capability `files_external`). */
export function useExternalSharingEnabled(): boolean {
  return useServerCapability("files_external", false);
}

export function useExternalPeople(enabled = true) {
  return useQuery({
    queryKey: ["files", "sharing", "external-people"],
    queryFn: ({ signal }) => apiGet<PeopleResponse>("/files/external-people", signal),
    enabled,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["files", "sharing"] });
    void qc.invalidateQueries({ queryKey: ["sharing"] });
  };
}

/** Share an item with a person outside Rave (makes or reuses their account, mails them). */
export function useInviteExternal() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, name, email }: { id: number; name: string; email: string }) =>
      apiPost<InviteResponse>(`/files/${id}/external-shares`, { name, email }),
    onSettled: invalidate,
  });
}

export type PersonAction = "disable" | "enable" | "resend";

export function usePersonAction() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: PersonAction }) =>
      apiPost<Person>(`/files/external-people/${encodeURIComponent(id)}/${action}`, {}),
    onSettled: invalidate,
  });
}

export function useRemovePerson() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ ok: boolean; account_deleted: boolean }>(`/files/external-people/${encodeURIComponent(id)}`),
    onSettled: invalidate,
  });
}

/** Which of the owner's tags a share's recipient may set. */
export function useSetShareTags() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ share, tagIds }: { share: string; tagIds: string[] }) =>
      apiPut<{ tag_ids: string[] }>(`/files/shares/${encodeURIComponent(share)}/tags`, { tag_ids: tagIds }),
    onSettled: invalidate,
  });
}

/** Whether a share's recipient sees the files' document fields (on by default). */
export function useSetShareFields() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ share, show }: { share: string; show: boolean }) =>
      apiPut<{ show: boolean }>(`/files/shares/${encodeURIComponent(share)}/fields`, { show }),
    onSettled: invalidate,
  });
}

// The recipient's side of a share.

export function useShareMarks(share: string | null, folder: number | null) {
  return useQuery({
    queryKey: ["files", "shared-with-me", share, folder, "marks"],
    queryFn: ({ signal }) =>
      apiGet<ShareMarks>(`/files/shared-with-me/${encodeURIComponent(share!)}/marks${folder !== null ? `?folder=${folder}` : ""}`, signal),
    enabled: share !== null,
  });
}

export function useNewInShare(share: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["files", "shared-with-me", share, "new"],
    queryFn: ({ signal }) =>
      apiGet<{ since: number | null; items: SharedEntry[] }>(`/files/shared-with-me/${encodeURIComponent(share!)}/new`, signal),
    enabled: share !== null && enabled,
  });
}

function useInvalidateShared() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ["files", "shared-with-me"] });
}

export function useSetSeen() {
  const invalidate = useInvalidateShared();
  return useMutation({
    mutationFn: ({ share, fileIds, seen }: { share: string; fileIds: number[]; seen: boolean }) =>
      apiPost<{ ok: boolean }>(`/files/shared-with-me/${encodeURIComponent(share)}/seen`, { file_ids: fileIds, seen }),
    onSettled: invalidate,
  });
}

export function useToggleShareTag() {
  const invalidate = useInvalidateShared();
  return useMutation({
    mutationFn: ({ share, tag, file, on }: { share: string; tag: string; file: number; on: boolean }) => {
      const path = `/files/shared-with-me/${encodeURIComponent(share)}/tags/${encodeURIComponent(tag)}?file=${file}`;
      return on ? apiPut<{ ok: boolean }>(path, {}) : apiDelete<{ ok: boolean }>(path);
    },
    onSettled: invalidate,
  });
}

export function useGuestMe(enabled = true) {
  return useQuery({
    queryKey: ["external", "me"],
    queryFn: ({ signal }) => apiGet<GuestMe>("/external/me", signal),
    enabled,
  });
}

/** Whether the person outside Rave gets the daily mail about new files. */
export function useGuestDigest(enabled = true) {
  return useQuery({
    queryKey: ["external", "digest"],
    queryFn: ({ signal }) => apiGet<{ on: boolean }>("/external/digest", signal),
    enabled,
  });
}

/** Turn their daily mail about new files on or off. */
export function useSetGuestDigest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => apiPut<{ on: boolean }>("/external/digest", { on }),
    onSuccess: (data) => qc.setQueryData(["external", "digest"], data),
  });
}

// Administrators.

export function useAdminExternalUsers(enabled = true) {
  return useQuery({
    queryKey: ["admin", "external-users"],
    queryFn: ({ signal }) => apiGet<{ people: AdminPerson[]; enabled: boolean }>("/admin/external-users", signal),
    enabled,
  });
}

export function useAdminExternalAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "disable" | "enable" | "delete" }) =>
      action === "delete"
        ? apiDelete<{ ok: boolean }>(`/admin/external-users/${encodeURIComponent(id)}`)
        : apiPost<{ ok: boolean }>(`/admin/external-users/${encodeURIComponent(id)}/${action}`, {}),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["admin", "external-users"] }),
  });
}
