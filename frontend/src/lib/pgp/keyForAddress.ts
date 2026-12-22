import * as openpgp from 'openpgp';
import { hasAddress } from './keyAddress';

/**
 * From a key server's answer (one or more armored keys): the first public
 * key that can be used, not revoked or expired (it has an encryption key and
 * a primary user), and whose user IDs carry `email`, armored; else null.
 * A server may return an old revoked key before the one in use.
 */
export async function keyForAddress(armored: string, email: string): Promise<string | null> {
  const keys = await openpgp.readKeys({ armoredKeys: armored });
  for (const key of keys) {
    if (key.isPrivate()) continue;
    try {
      await key.getEncryptionKey();
      await key.getPrimaryUser();
    } catch {
      continue;
    }
    if (hasAddress(key.users.map((u) => u.userID?.email ?? ''), email)) return key.armor();
  }
  return null;
}

/** A key's user IDs: as written ("Alice <alice@example.com>") and their addresses (lower case). */
export type KeyUserIds = { userIds: string[]; emails: string[] };

/**
 * The user IDs of an armored key (one of the user's own): what Settings →
 * Accounts shows for an address and what decides whether a key carries it
 * (other mail programs show a signature as not from the sender when the
 * key's user IDs lack the From address).
 */
export async function keyUserIds(armored: string): Promise<KeyUserIds> {
  const key = await openpgp.readKey({ armoredKey: armored });
  const userIds: string[] = [];
  const emails: string[] = [];
  for (const u of key.users) {
    if (!u.userID) continue;
    const text = u.userID.userID || (u.userID.email ? `<${u.userID.email}>` : '');
    if (text) userIds.push(text);
    const email = u.userID.email?.trim().toLowerCase();
    if (email && !emails.includes(email)) emails.push(email);
  }
  return { userIds, emails };
}
