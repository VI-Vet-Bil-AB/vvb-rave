"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/api";
import { errorMessage } from "@/lib/apiErrors";
import { invalidateFiles } from "@/hooks/useFiles";
import type {
  DocBulkBody,
  DocBulkResponse,
  DocChange,
  DocFieldBody,
  DocFieldPatch,
  DocLists,
  DocRule,
  DocRuleBody,
  DocRulesResponse,
  FileDocument,
  NextAsnResponse,
  PaymentDetails,
} from "@/types/docFields";

/*
 * Document fields of Files (backend routes/files_docs.rs): the user's
 * document types, correspondents and custom fields, a file's document
 * (date, correspondent, type, ASN, custom fields, notes) and the document
 * rules. Cached under ["files", ...] like the rest of Files, so a
 * FilesChanged event loads them again too.
 */

const LISTS = ["files", "document-fields"] as const;
const RULES = ["files", "document-rules"] as const;

/** Which list of names: document types or correspondents. */
export type DocNamedList = "types" | "correspondents";

export function useDocLists(enabled = true) {
  return useQuery({ queryKey: LISTS, queryFn: () => apiGet<DocLists>("/files/document-fields"), enabled, staleTime: 30_000 });
}

export function useFileDocument(id: number | null) {
  return useQuery({
    queryKey: ["files", "document", id],
    queryFn: () => apiGet<FileDocument>(`/files/${id}/document`),
    enabled: id !== null,
  });
}

/**
 * The payment details found in a file (due date, amount, account,
 * reference, payee), each with where it was found and whether its field
 * holds it. Nothing is written by asking.
 */
/**
 * The payment details found in a file: the owner's (`/files/{id}/document/payment`),
 * or from `path` (a share's recipient: `guestPaymentPath`).
 */
export function usePaymentDetails(id: number | null, path?: string) {
  return useQuery({
    queryKey: path ? ["files", "payment", id, path] : ["files", "payment", id],
    queryFn: () => apiGet<PaymentDetails>(path ?? `/files/${id}/document/payment`),
    enabled: id !== null,
  });
}

function useDocMutation<A, T>(fn: (arg: A) => Promise<T>, options: { quiet?: boolean } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      // A file's document as the server has it now: shown at once.
      if (data && typeof data === "object" && "file_id" in data && "notes" in data) {
        qc.setQueryData(["files", "document", (data as unknown as FileDocument).file_id], data);
      }
      if (data && typeof data === "object" && "types" in data && "fields" in data) qc.setQueryData(LISTS, data);
    },
    onSettled: () => invalidateFiles(qc),
    onError: options.quiet ? undefined : (err) => toast.error(errorMessage(err)),
  });
}

/** Set (or with null clear) a file's date, correspondent, type, ASN or custom fields. */
export const usePatchDocument = (options: { quiet?: boolean } = {}) =>
  useDocMutation(({ id, change }: { id: number; change: DocChange }) => apiPatch<FileDocument>(`/files/${id}/document`, change), options);

/** The date read from the file's text again (422 DOC_NO_DATE when there is none). */
export const useReadDocumentDate = () =>
  useDocMutation((id: number) => apiPost<FileDocument>(`/files/${id}/document/read-date`, {}), { quiet: true });

/**
 * The payment details (due date, amount, account, reference, payee) read
 * from the file's QR codes and text again, into fields of their own named in
 * `lang` when new (422 DOC_NO_PAYMENT when there are none). Values set by
 * hand stay.
 */
export const useReadPaymentDetails = () =>
  useDocMutation(({ id, lang }: { id: number; lang: string }) => apiPost<FileDocument>(`/files/${id}/document/read-payment`, { lang }), { quiet: true });

export const useAddDocNote = () =>
  useDocMutation(({ id, body }: { id: number; body: string }) => apiPost<FileDocument>(`/files/${id}/notes`, { body }));

export const useDeleteDocNote = () =>
  useDocMutation(({ id, note }: { id: number; note: number }) => apiDelete<FileDocument>(`/files/${id}/notes/${note}`));

/** A type, correspondent or date on many files (folders are left out). */
export const useBulkDocument = () => useDocMutation((body: DocBulkBody) => apiPost<DocBulkResponse>("/files/documents/bulk", body));

/** The next free ASN (one more than the highest). */
export async function fetchNextAsn(): Promise<number> {
  return (await apiGet<NextAsnResponse>("/files/document-fields/next-asn")).asn;
}

export const useAddNamed = () =>
  useDocMutation(({ list, name }: { list: DocNamedList; name: string }) => apiPost<DocLists>(`/files/document-fields/${list}`, { name }));

export const useRenameNamed = () =>
  useDocMutation(({ list, id, name }: { list: DocNamedList; id: number; name: string }) => apiPatch<DocLists>(`/files/document-fields/${list}/${id}`, { name }));

export const useDeleteNamed = () =>
  useDocMutation(({ list, id }: { list: DocNamedList; id: number }) => apiDelete<DocLists>(`/files/document-fields/${list}/${id}`));

export const useAddDocField = () => useDocMutation((body: DocFieldBody) => apiPost<DocLists>("/files/document-fields/fields", body));

export const useUpdateDocField = () =>
  useDocMutation(({ id, patch }: { id: number; patch: DocFieldPatch }) => apiPatch<DocLists>(`/files/document-fields/fields/${id}`, patch));

export const useDeleteDocField = () => useDocMutation((id: number) => apiDelete<DocLists>(`/files/document-fields/fields/${id}`));

export function useDocRules(enabled = true) {
  return useQuery({ queryKey: RULES, queryFn: () => apiGet<DocRulesResponse>("/files/document-rules"), enabled });
}

function useRuleMutation<A, T>(fn: (arg: A) => Promise<T>, options: { quiet?: boolean } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: RULES }),
    onError: options.quiet ? undefined : (err) => toast.error(errorMessage(err)),
  });
}

/** Create (no id) or replace a rule (`quiet`: the caller shows the error). */
export const useSaveDocRule = (options: { quiet?: boolean } = {}) =>
  useRuleMutation(
    ({ id, body }: { id?: number; body: DocRuleBody }) =>
      id === undefined ? apiPost<DocRule>("/files/document-rules", body) : apiPut<DocRule>(`/files/document-rules/${id}`, body),
    options,
  );

export const useDeleteDocRule = () => useRuleMutation((id: number) => apiDelete<DocRulesResponse>(`/files/document-rules/${id}`));

export const useReorderDocRules = () => useRuleMutation((ids: number[]) => apiPut<DocRulesResponse>("/files/document-rules/order", { ids }));
