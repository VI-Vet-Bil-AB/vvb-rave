import { apiGet } from '@/lib/api';
import type { KeyServerLookupResponse } from '@/types/pgp';
import { keyForAddress } from './client';
import { lookupWkd } from './wkd';

/** Where a public key came from: `wkd`, or the key server's name. */
export type KeySource = 'wkd' | (string & {});

export type FoundKey = { key: string; source: KeySource };

/** Find the public key for `email`: WKD first (the address's own domain),
 *  then the server's public key servers (`PGP_KEYSERVERS`). A key server's
 *  key is only taken when one of its user IDs is the address. The server
 *  asks key servers only for a user with PGP keys of their own (else, and
 *  when a key server did not answer, `found: false`), and caches answers. */
export async function lookupPublicKey(email: string): Promise<FoundKey | null> {
  const wkd = await lookupWkd(email).catch(() => null);
  if (wkd) return { key: wkd, source: 'wkd' };

  const res = await apiGet<KeyServerLookupResponse>(
    `/pgp/keyserver?email=${encodeURIComponent(email)}`,
  ).catch(() => null);
  if (!res?.found || !res.public_key || !res.source) return null;
  const key = await keyForAddress({ armored: res.public_key, email }).catch(() => null);
  return key ? { key, source: res.source } : null;
}
