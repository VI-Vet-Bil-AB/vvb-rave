import type { FileSort, SharedCrumb, SharedEntry } from "./files";

/*
 * Inside a share, as its recipient sees it (backend routes/files_guest.rs):
 * people outside Rave's page.
 */

/** A file's document fields as the recipient sees them (the share shows them). */
export interface GuestDocument {
  date?: string;
  correspondent?: string;
  doc_type?: string;
  asn?: number;
}

export interface GuestItem extends SharedEntry {
  etag: string;
  created_at: number;
  document?: GuestDocument;
  /** Search: the folders it is in below the shared item (`a/b`). */
  path?: string;
  snippet?: string;
  snippet_highlights?: Array<[number, number]>;
  /** A document's pages, when counted. */
  pages?: number;
}

export interface GuestItemsResponse {
  path: SharedCrumb[];
  items: GuestItem[];
  total: number;
  /** The share shows document fields. */
  fields: boolean;
}

export interface GuestField {
  name: string;
  kind: string;
  value: string;
  currency: string;
}

export interface GuestDetails {
  item: GuestItem;
  fields_shown: boolean;
  fields: GuestField[];
  versions: number;
  version_at: number | null;
}

/** Their search: words, and the filters the share allows. */
export interface GuestSearch {
  q: string;
  from: string;
  to: string;
  correspondent: string;
  type: string;
  tag: string;
}

export const EMPTY_SEARCH: GuestSearch = { q: "", from: "", to: "", correspondent: "", type: "", tag: "" };

export interface GuestSearchResponse {
  items: GuestItem[];
  total: number;
  fields: boolean;
}

export interface GuestFilters {
  fields: boolean;
  correspondents: string[];
  types: string[];
}

/** Their sorts (`type` too, as the Files list's header offers it). */
export type GuestSort = FileSort;

export interface GuestSession {
  id: string;
  user_agent: string;
  created_at: number | null;
  last_active: number;
  current: boolean;
}

export interface ZipCheck {
  files: number;
  bytes: number;
  name: string;
}
