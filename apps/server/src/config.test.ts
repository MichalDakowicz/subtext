import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const CODE = '0123456789abcdef';
const VAULT_MASTER_KEY = 'ab'.repeat(32);

describe('loadConfig', () => {
  it('does not start with an invite code that can be guessed, and does not print it', () => {
    for (const env of [{}, { INVITE_CODE: CODE.slice(1) }, { INVITE_CODE: `${CODE.slice(1)} ` }]) {
      const start = () => loadConfig({ VAULT_MASTER_KEY, ...env });
      expect(start).toThrow('INVITE_CODE needs at least 16 characters');
      expect(start).not.toThrow(CODE.slice(1));
    }
    expect(loadConfig({ VAULT_MASTER_KEY, REGISTRATION_MODE: 'closed' }).registrationMode).toBe('closed');
  });

  it('asks for an invite when REGISTRATION_MODE is empty, and stops on a typo without printing values', () => {
    expect(loadConfig({ VAULT_MASTER_KEY, REGISTRATION_MODE: '', INVITE_CODE: CODE }).registrationMode).toBe('invite');

    const typo = () => loadConfig({ VAULT_MASTER_KEY, REGISTRATION_MODE: 'opne', SUPABASE_URL: 'secret-value' });
    expect(typo).toThrow('Invalid environment: SUPABASE_URL, REGISTRATION_MODE');
  });

  it('does not start with a master key that is not 32 bytes', () => {
    // Buffer.from(..., 'hex') stops at the first wrong character without a word, and the key would be too short.
    for (const key of ['', 'ab'.repeat(31), `${'ab'.repeat(31)}xy`]) {
      const start = () => loadConfig({ VAULT_MASTER_KEY: key, INVITE_CODE: CODE });
      expect(start).toThrow(/^Invalid environment: VAULT_MASTER_KEY$/);
    }
  });

  it('gives the browser SUPABASE_URL when there is no public one', () => {
    const config = loadConfig({ VAULT_MASTER_KEY, SUPABASE_URL: 'http://db.test', INVITE_CODE: CODE });
    expect(config.supabasePublicUrl).toBe('http://db.test');
  });
});
