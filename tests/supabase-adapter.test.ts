import { describe, expect, it } from 'vitest';
import {
  ALLOWED_SUPABASE_TABLES,
  buildSupabaseHeaders,
  normalizeSupabaseApiUrl,
} from '../src/lib/supabase.ts';

describe('Supabase Adapter Security & Modern Key Support', () => {
  it('normalizes Supabase Dashboard URLs and valid project API URLs', () => {
    expect(
      normalizeSupabaseApiUrl('https://supabase.com/dashboard/project/abcdefghijklmno12345')
    ).toBe('https://abcdefghijklmno12345.supabase.co');

    expect(
      normalizeSupabaseApiUrl('https://abcdefghijklmno12345.supabase.co/')
    ).toBe('https://abcdefghijklmno12345.supabase.co');
  });

  it('rejects non-HTTPS, private network, and non-Supabase hosts (SSRF guard)', () => {
    expect(normalizeSupabaseApiUrl('http://127.0.0.1:54321')).toBe('');
    expect(normalizeSupabaseApiUrl('http://169.254.169.254/latest/meta-data')).toBe('');
    expect(normalizeSupabaseApiUrl('https://evil.example.com')).toBe('');
    expect(normalizeSupabaseApiUrl('https://user:pass@abcde.supabase.co')).toBe('');
  });

  it('uses apikey-only header for modern sb_publishable/sb_secret keys and Bearer for JWT keys', () => {
    const opaqueHeaders = buildSupabaseHeaders('sb_secret_example_opaque_placeholder');
    expect(opaqueHeaders.apikey).toBe('sb_secret_example_opaque_placeholder');
    expect(opaqueHeaders.Authorization).toBeUndefined();

    const jwtHeaders = buildSupabaseHeaders('eyJhbGciOiJIUzI1NiJ9.payload.sig');
    expect(jwtHeaders.apikey).toBe('eyJhbGciOiJIUzI1NiJ9.payload.sig');
    expect(jwtHeaders.Authorization).toBe('Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig');
  });

  it('enforces explicit allowlist of all 9 ExamNexus Supabase tables', () => {
    expect(ALLOWED_SUPABASE_TABLES).toHaveLength(9);
    expect(ALLOWED_SUPABASE_TABLES).toContain('study_materials');
    expect(ALLOWED_SUPABASE_TABLES).toContain('notifications');
  });
});
