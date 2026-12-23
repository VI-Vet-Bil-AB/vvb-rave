import type { FileEntry, SharedEntry } from "@/types/files";
import type { MessageTag } from "@/types/generated/MessageTag";
import type { GuestItem } from "@/types/guestShare";

/** A row of theirs as the Files list and grid take it (read-only: no source, no retention). */
export function toFileEntry(r: SharedEntry & Partial<GuestItem>, tags: MessageTag[]): FileEntry {
  const d = r.document;
  return {
    id: r.id,
    parent_id: null,
    name: r.name,
    kind: r.kind,
    file_type: r.file_type,
    size: r.size,
    mime: r.mime,
    created_at: r.created_at ?? r.modified_at,
    modified_at: r.modified_at,
    trashed_at: null,
    etag: r.etag ?? String(r.modified_at),
    version_id: null,
    source: "upload",
    source_message: null,
    source_chat: null,
    tags,
    path: r.path || undefined,
    snippet: r.snippet,
    snippet_highlights: r.snippet_highlights,
    pages: r.pages,
    document: d
      ? { date: d.date ?? null, date_auto: false, correspondent_id: null, correspondent: d.correspondent ?? null, type_id: null, doc_type: d.doc_type ?? null, asn: d.asn ?? null }
      : undefined,
  };
}

/** Download by a link: the browser saves it as it arrives. */
export function saveLink(url: string, name?: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name ?? "";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
