import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const WEB_ROOT = path.join(findRepoRoot(import.meta.url), 'apps', 'web');

const SERVER_ONLY_MODULES: readonly string[] = [
  'lib/token-crypto.ts',
  'lib/oauth-utils.ts',
  'lib/youtube.ts',
  'lib/instagram.ts',
  'lib/social-accounts.ts',
  'lib/account-needs-reconnect.ts',
  'lib/owner-alert-mail.ts',
  'lib/supabase/server.ts',
  'lib/supabase/service.ts',
  'lib/rate-limit.ts',
  'lib/upload/handlers.ts',
];

describe('server-only guard', () => {
  it.each(SERVER_ONLY_MODULES)('%s declares import "server-only"', (relativePath) => {
    const source = readFileSync(path.resolve(WEB_ROOT, relativePath), 'utf8');
    expect(source).toMatch(/^import 'server-only';$/m);
  });

  it('shared/client modules do NOT declare "server-only"', () => {
    const sharedModules: readonly string[] = [
      'lib/types.ts',
      'lib/errors.ts',
      'lib/timeout.ts',
      'lib/api.ts',
      'lib/client-logger.ts',
      'lib/supabase/client.ts',
      'lib/media/upload-schema.ts',
    ];
    for (const relativePath of sharedModules) {
      const source = readFileSync(path.resolve(WEB_ROOT, relativePath), 'utf8');
      expect(source, `${relativePath} should not import server-only`).not.toMatch(
        /import 'server-only';/,
      );
    }
  });

  it('client components use the client logger, never the server logger', () => {
    const clientComponents: readonly string[] = [
      'app/global-error.tsx',
      'app/login/page.tsx',
    ];
    for (const relativePath of clientComponents) {
      const source = readFileSync(path.resolve(WEB_ROOT, relativePath), 'utf8');
      expect(
        source,
        `${relativePath} must import lib/client-logger, not lib/logger`,
      ).not.toContain("from '@/lib/logger'");
    }
  });
});
