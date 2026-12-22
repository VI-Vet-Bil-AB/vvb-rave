import type { PgpKeySummary } from '@/types/pgp';

/** Why a key is an address's: assigned to it (Settings → Accounts), or its user IDs carry the address. */
export type OwnKeyWhy = 'assigned' | 'userId';

export type OwnKeyChoice = { key: PgpKeySummary; why: OwnKeyWhy };

type IdentityLike = { id: number; email: string };

const lower = (s: string) => s.trim().toLowerCase();

/**
 * The user's own key for one of their addresses, as Rave picks it: one
 * assigned to an identity with that address, else the first (newest) whose
 * user IDs carry the address. Null when none does. `emailsOf` gives a key's
 * user ID addresses (lower case; undefined while not yet read).
 */
export function ownKeyFor(
  email: string,
  keys: PgpKeySummary[],
  identities: IdentityLike[],
  emailsOf: (key: PgpKeySummary) => string[] | undefined,
): OwnKeyChoice | null {
  const want = lower(email);
  if (!want) return null;
  const ids = new Set(identities.filter((i) => lower(i.email) === want).map((i) => i.id));
  const assigned = keys.find((k) => k.identity_id != null && ids.has(k.identity_id));
  if (assigned) return { key: assigned, why: 'assigned' };
  const carries = keys.find((k) => emailsOf(k)?.includes(want));
  return carries ? { key: carries, why: 'userId' } : null;
}

/** Keys assigned to an identity with `email` (to unassign when another is chosen, or automatic). */
export function assignedTo(email: string, keys: PgpKeySummary[], identities: IdentityLike[]): PgpKeySummary[] {
  const want = lower(email);
  const ids = new Set(identities.filter((i) => lower(i.email) === want).map((i) => i.id));
  return keys.filter((k) => k.identity_id != null && ids.has(k.identity_id));
}

/** A fingerprint shortened as mail programs show it: its last 16 hex digits, in groups of four. */
export function shortFingerprint(fingerprint: string): string {
  const fp = fingerprint.replace(/\s+/g, '').toUpperCase();
  return (fp.slice(-16).match(/.{1,4}/g) ?? [fp]).join(' ');
}
