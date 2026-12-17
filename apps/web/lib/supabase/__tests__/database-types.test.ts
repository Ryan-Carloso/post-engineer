import { describe, it, expect, expectTypeOf } from 'vitest';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import type { Database } from '@/lib/supabase/database.gen';
import { ACCOUNT_PROVIDERS, SOCIAL_PROVIDERS } from '@/lib/providers/registry';

type SocialAccountInsert = Database['public']['Tables']['social_accounts']['Insert'];

describe('database.gen.ts', () => {
  it('is up to date with the generator', () => {
    const root = findRepoRoot(import.meta.url);
    const output = execFileSync('node', [join(root, 'scripts', 'db', 'generate-types.mjs'), '--check'], {
      encoding: 'utf8',
    });
    expect(output).toContain('up to date');
  });

  it('narrows enum CHECK columns to the values the database accepts', () => {
    expectTypeOf<(typeof ACCOUNT_PROVIDERS)[number]>().toEqualTypeOf<SocialAccountInsert['provider']>();
    expectTypeOf<'tiktok'>().not.toExtend<SocialAccountInsert['provider']>();
    expect(SOCIAL_PROVIDERS).toContain('threads');
  });

  it('requires NOT NULL columns without a default on insert', () => {
    expectTypeOf<{ provider: 'youtube' }>().not.toExtend<SocialAccountInsert>();
    expectTypeOf<{
      user_id: string;
      provider: 'youtube';
      provider_account_id: string;
      account_metadata: unknown;
      encrypted_tokens: string;
    }>().toExtend<SocialAccountInsert>();
  });
});
