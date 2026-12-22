import { describe, expect, it } from 'vitest';
import { assignedTo, ownKeyFor, shortFingerprint } from '../ownKey';

const key = (id: string, identity_id: number | null = null) => ({ id, identity_id, fingerprint: id, public_key: id, created_at: 0 });
const identities = [
  { id: 1, email: 'anna@example.com' },
  { id: 2, email: 'Anna@Work.example' },
  // The same address on another account: a key assigned to either is the address's.
  { id: 3, email: 'anna@work.example' },
];
const emails: Record<string, string[]> = { home: ['anna@example.com'], work: ['anna@work.example'], none: [] };
const emailsOf = (k: { id: string }) => emails[k.id];

describe('ownKeyFor', () => {
  it('takes a key assigned to an identity with the address first', () => {
    expect(ownKeyFor('anna@example.com', [key('home'), key('work', 1)], identities, emailsOf)).toEqual({ key: key('work', 1), why: 'assigned' });
    expect(ownKeyFor('ANNA@work.example', [key('home'), key('none', 3)], identities, emailsOf)?.key.id).toBe('none');
  });

  it('else the first (newest) key whose user IDs carry the address, case ignored', () => {
    expect(ownKeyFor('anna@work.example', [key('home'), key('work')], identities, emailsOf)).toEqual({ key: key('work'), why: 'userId' });
    expect(ownKeyFor('Anna@Example.com', [key('home'), key('work')], identities, emailsOf)?.why).toBe('userId');
  });

  it('is null when no key fits, or while user IDs are not read yet', () => {
    expect(ownKeyFor('other@example.com', [key('home'), key('work')], identities, emailsOf)).toBeNull();
    expect(ownKeyFor('anna@example.com', [key('home')], identities, () => undefined)).toBeNull();
    expect(ownKeyFor('', [key('home')], identities, emailsOf)).toBeNull();
  });
});

describe('assignedTo', () => {
  it('lists the keys assigned to any identity with the address', () => {
    expect(assignedTo('anna@work.example', [key('a', 2), key('b', 3), key('c', 1), key('d')], identities).map((k) => k.id)).toEqual(['a', 'b']);
  });
});

describe('shortFingerprint', () => {
  it('shows the last 16 hex digits in groups of four', () => {
    expect(shortFingerprint('0123456789abcdef0123456789ABCDEF01234567')).toBe('89AB CDEF 0123 4567');
    expect(shortFingerprint('ABCD1234')).toBe('ABCD 1234');
  });
});
