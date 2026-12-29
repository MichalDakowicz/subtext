import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const CODE = '0123456789abcdef';

describe('loadConfig', () => {
  it('does not start with an invite code that can be guessed, and does not print it', () => {
    for (const env of [{}, { INVITE_CODE: CODE.slice(1) }, { INVITE_CODE: `${CODE.slice(1)} ` }]) {
      const start = () => loadConfig(env);
      expect(start).toThrow('INVITE_CODE needs at least 16 characters');
      expect(start).not.toThrow(CODE.slice(1));
    }
    expect(loadConfig({ REGISTRATION_MODE: 'closed' }).registrationMode).toBe('closed');
  });

  it('asks for an invite when REGISTRATION_MODE is empty, and stops on a typo without printing values', () => {
    expect(loadConfig({ REGISTRATION_MODE: '', INVITE_CODE: CODE }).registrationMode).toBe('invite');

    const typo = () => loadConfig({ REGISTRATION_MODE: 'opne', SUPABASE_URL: 'secret-value' });
    expect(typo).toThrow('Invalid environment: SUPABASE_URL, REGISTRATION_MODE');
  });

  it('gives the browser SUPABASE_URL when there is no public one', () => {
    expect(loadConfig({ SUPABASE_URL: 'http://db.test', INVITE_CODE: CODE }).supabasePublicUrl).toBe('http://db.test');
  });
});
