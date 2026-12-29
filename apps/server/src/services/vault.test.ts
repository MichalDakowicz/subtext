import { describe, expect, it } from 'vitest';
import { OTHER_USER_ID, USER_ID } from '../testing/fake-supabase.js';
import { openSecret, sealSecret, type SealedSecret } from './vault.js';

const MASTER_KEY = Buffer.alloc(32, 7);
const OWNER = { userId: USER_ID, provider: 'tmdb' } as const;

function flipBit(base64: string): string {
  const bytes = Buffer.from(base64, 'base64');
  bytes[0]! ^= 1;
  return bytes.toString('base64');
}

describe('vault', () => {
  it('opens what it sealed, and never seals the same way twice', () => {
    const [first, second] = [sealSecret(MASTER_KEY, OWNER, 'a key'), sealSecret(MASTER_KEY, OWNER, 'a key')];
    expect(openSecret(MASTER_KEY, OWNER, first)).toBe('a key');
    expect(openSecret(MASTER_KEY, OWNER, second)).toBe('a key');
    // A repeated IV would give the key stream away.
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it('does not open for anybody else, with another master key or after a change', () => {
    const sealed = sealSecret(MASTER_KEY, OWNER, 'a key');
    const changed = (over: Partial<SealedSecret>) => openSecret(MASTER_KEY, OWNER, { ...sealed, ...over });

    expect(openSecret(MASTER_KEY, { ...OWNER, userId: OTHER_USER_ID }, sealed)).toBeNull();
    expect(openSecret(MASTER_KEY, { ...OWNER, provider: 'openai' }, sealed)).toBeNull();
    expect(openSecret(Buffer.alloc(32, 8), OWNER, sealed)).toBeNull();
    expect(changed({ ciphertext: flipBit(sealed.ciphertext) })).toBeNull();
    expect(changed({ iv: '' })).toBeNull();
    // Node 22 takes a tag of 4 bytes unless told otherwise, and that one can be guessed.
    const short = Buffer.from(sealed.auth_tag, 'base64').subarray(0, 4).toString('base64');
    expect(changed({ auth_tag: short })).toBeNull();
  });
});
