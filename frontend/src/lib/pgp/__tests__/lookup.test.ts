import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  wkd: vi.fn(),
  apiGet: vi.fn(),
  keyForAddress: vi.fn(),
}));

vi.mock('../wkd', () => ({ lookupWkd: h.wkd }));
vi.mock('@/lib/api', () => ({ apiGet: h.apiGet }));
vi.mock('../client', () => ({ keyForAddress: h.keyForAddress }));

import { lookupPublicKey } from '../lookup';

const SERVER_KEY = '-----BEGIN PGP PUBLIC KEY BLOCK-----\nserver\n-----END PGP PUBLIC KEY BLOCK-----';

beforeEach(() => {
  vi.clearAllMocks();
  h.keyForAddress.mockImplementation(async ({ armored }: { armored: string }) => `checked:${armored}`);
});

describe('lookupPublicKey: WKD first, then the key servers', () => {
  it('takes the WKD key and does not ask the key servers', async () => {
    h.wkd.mockResolvedValue('WKD-KEY');
    expect(await lookupPublicKey('alice@example.com')).toEqual({ key: 'WKD-KEY', source: 'wkd' });
    expect(h.apiGet).not.toHaveBeenCalled();
    expect(h.keyForAddress).not.toHaveBeenCalled();
  });

  it('asks the key servers when WKD has none, and names the server', async () => {
    h.wkd.mockResolvedValue(null);
    h.apiGet.mockResolvedValue({ found: true, public_key: SERVER_KEY, source: 'keys.openpgp.org' });
    expect(await lookupPublicKey('bob+tag@example.com')).toEqual({
      key: `checked:${SERVER_KEY}`,
      source: 'keys.openpgp.org',
    });
    expect(h.wkd.mock.invocationCallOrder[0]).toBeLessThan(h.apiGet.mock.invocationCallOrder[0]);
    expect(h.apiGet).toHaveBeenCalledWith('/pgp/keyserver?email=bob%2Btag%40example.com');
    expect(h.keyForAddress).toHaveBeenCalledWith({ armored: SERVER_KEY, email: 'bob+tag@example.com' });
  });

  it('asks the key servers when the WKD lookup fails', async () => {
    h.wkd.mockRejectedValue(new Error('Invalid email domain'));
    h.apiGet.mockResolvedValue({ found: true, public_key: SERVER_KEY, source: 'keys.mailvelope.com' });
    expect(await lookupPublicKey('bob@example.com')).toMatchObject({ source: 'keys.mailvelope.com' });
  });

  it("drops a key server's key that does not carry the address", async () => {
    h.wkd.mockResolvedValue(null);
    h.apiGet.mockResolvedValue({ found: true, public_key: SERVER_KEY, source: 'keys.openpgp.org' });
    h.keyForAddress.mockResolvedValue(null);
    expect(await lookupPublicKey('bob@example.com')).toBeNull();
    h.keyForAddress.mockRejectedValue(new Error('Misformed armored text'));
    expect(await lookupPublicKey('bob@example.com')).toBeNull();
  });

  it('is null when neither has one, the key servers are off or fail', async () => {
    h.wkd.mockResolvedValue(null);
    h.apiGet.mockResolvedValue({ found: false, public_key: null, source: null });
    expect(await lookupPublicKey('nobody@example.com')).toBeNull();
    h.apiGet.mockRejectedValue(new Error('PGP is not enabled'));
    expect(await lookupPublicKey('nobody@example.com')).toBeNull();
    expect(h.keyForAddress).not.toHaveBeenCalled();
  });
});
