import type { SharedEntry } from "@/types/files";

/*
 * People outside Rave (FILES_EXTERNAL_USERS, backend routes/files_external.rs):
 * Files-only accounts someone shared files with.
 */

export type PersonStatus = "invited" | "active" | "off" | "disabled";

export interface PersonShare {
  id: string;
  file_id: number;
  created_at: number;
  last_access_at: number | null;
  item?: SharedEntry;
  /** The owner's tags they may set on the files in it. */
  tag_ids: string[];
  /** Whether they see the files' document fields (date, correspondent, type, ASN, custom fields). */
  show_fields: boolean;
}

export interface PersonActivity {
  at: number;
  event: string;
  detail: string | null;
}

export interface Person {
  id: string;
  name: string;
  email: string;
  status: PersonStatus;
  invited_at: number;
  last_login_at: number | null;
  invite_expires_at: number | null;
  shares: PersonShare[];
  activity: PersonActivity[];
}

export interface PeopleResponse {
  people: Person[];
  enabled: boolean;
}

/** Why the mail to them did not go out (the share is made regardless). */
export interface InviteMailError {
  /** FILES_EXTERNAL_NO_SENDER (nothing to send through) or FILES_EXTERNAL_MAIL_FAILED. */
  code: string;
  /** The mail server's or settings' reason (FILES_EXTERNAL_MAIL_FAILED). */
  detail?: string;
}

export interface InviteResponse {
  person: Person;
  sent: boolean;
  mailError?: InviteMailError;
}

export interface AdminPerson {
  id: string;
  name: string;
  email: string;
  created_at: number;
  last_login_at: number | null;
  disabled: boolean;
  password_set: boolean;
  invite_pending: boolean;
  invited_by: { login: string; off: boolean }[];
  shares: number;
}

export interface ShareTag {
  id: string;
  name: string;
  color: string;
}

/** A share's allowed tags and, for a person outside Rave, what is new and seen. */
export interface ShareMarks {
  allowed_tags: ShareTag[];
  tags: Record<string, string[]>;
  new: number[];
  seen: number[];
  since: number | null;
}

export interface GuestMe {
  email: string;
  name: string;
  shared_by: string[];
  last_login_at: number | null;
  previous_login_at: number | null;
}

export interface InvitationInfo {
  valid: boolean;
  email?: string;
  name?: string;
  invited_by?: string[];
  password_set?: boolean;
  min_password?: number;
}
