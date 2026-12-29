import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('asks for an invite when REGISTRATION_MODE is empty, and stops on a typo without printing values', () => {
    expect(loadConfig({ REGISTRATION_MODE: '' }).registrationMode).toBe('invite');

    const typo = () => loadConfig({ REGISTRATION_MODE: 'opne', SUPABASE_URL: 'secret-value' });
    expect(typo).toThrow('Invalid environment: SUPABASE_URL, REGISTRATION_MODE');
  });

  it('gives the browser SUPABASE_URL when there is no public one', () => {
    expect(loadConfig({ SUPABASE_URL: 'http://db.test' }).supabasePublicUrl).toBe('http://db.test');
  });
});
