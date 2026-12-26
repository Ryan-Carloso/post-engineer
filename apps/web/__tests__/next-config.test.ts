import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import nextConfig, { emptyServerOnlyPackages } from '../next.config';
import { EMBED_FRAME_ORIGINS } from '@/lib/embed-frame-origins';
import { findRepoRoot } from '../test/repo-root';

const headersFor = async (env: Record<string, string | undefined>): Promise<Array<{ key: string; value: string }>> => {
  const saved: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    saved[key] = process.env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    const { headers: loadHeaders } = nextConfig;
    if (loadHeaders === undefined) throw new Error('next.config has no headers()');
    const headerGroups = await loadHeaders();
    return headerGroups[0]?.headers ?? [];
  } finally {
    for (const key of Object.keys(env)) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
  }
};

describe('next.config headers', () => {
  it('keeps script-src strict in production except for the PostHog asset host and blob workers', async () => {
    const headers = await headersFor({ NODE_ENV: 'production', CYPRESS_COVERAGE: undefined });
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://*.posthog.com;");
    expect(csp).toContain("worker-src 'self' blob:;");
    expect(csp).not.toContain('unsafe-eval');
    expect(headers).toContainEqual({ key: 'X-Frame-Options', value: 'DENY' });
  });

  it('frames only the published-post embed origins', async () => {
    const headers = await headersFor({ NODE_ENV: 'production', CYPRESS_COVERAGE: undefined });
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    const frameSrc = /frame-src ([^;]+);/.exec(csp)?.[1]?.split(' ') ?? [];
    expect(frameSrc).toEqual(["'self'", ...EMBED_FRAME_ORIGINS]);
  });

  it('keeps form-action on this origin only', async () => {
    const headers = await headersFor({ NODE_ENV: 'production', CYPRESS_COVERAGE: undefined });
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    const formAction = /form-action ([^;]+);/.exec(csp)?.[1]?.split(' ') ?? [];
    expect(formAction).toEqual(["'self'"]);
  });

  it('builds frame-src from the shared embed origins instead of a second list', () => {
    const source = readFileSync(join(findRepoRoot(import.meta.url), 'apps/web/next.config.ts'), 'utf8');
    expect(source).toContain('from "./lib/embed-frame-origins"');
    for (const origin of EMBED_FRAME_ORIGINS) {
      expect(source).not.toContain(`'${origin}'`);
    }
  });

  it('keeps media and connect sources unchanged when R2_ENDPOINT is unset', async () => {
    const headers = await headersFor({ NODE_ENV: 'production', CYPRESS_COVERAGE: undefined, R2_ENDPOINT: '', NEXT_PUBLIC_SUPABASE_URL: '' });
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    expect(csp).toContain("img-src 'self' data: blob: https:;");
    expect(csp).toContain("media-src 'self' data: blob: https:;");
    expect(csp).toContain("connect-src 'self' https: wss:;");
    expect(csp).not.toContain('127.0.0.1:9000');
  });

  it('allows the custom storage origin on image, media and connect sources', async () => {
    const headers = await headersFor({
      NODE_ENV: 'production',
      CYPRESS_COVERAGE: undefined,
      R2_ENDPOINT: 'http://127.0.0.1:9000/',
      NEXT_PUBLIC_SUPABASE_URL: '',
    });
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    expect(csp).toContain("img-src 'self' data: blob: https: http://127.0.0.1:9000;");
    expect(csp).toContain("media-src 'self' data: blob: https: http://127.0.0.1:9000;");
    expect(csp).toContain("connect-src 'self' https: wss: http://127.0.0.1:9000;");
  });

  it('lets the browser reach a Supabase served over plain http, as the local stack is', async () => {
    const headers = await headersFor({
      NODE_ENV: 'development',
      CYPRESS_COVERAGE: undefined,
      R2_ENDPOINT: '',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    });
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    expect(csp).toContain("img-src 'self' data: blob: https: http://127.0.0.1:54321;");
    expect(csp).toContain("connect-src 'self' https: wss: http://127.0.0.1:54321;");
  });

  it('adds nothing for a Supabase served over https', async () => {
    const headers = await headersFor({
      NODE_ENV: 'production',
      CYPRESS_COVERAGE: undefined,
      R2_ENDPOINT: '',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    });
    const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    expect(csp).toContain("connect-src 'self' https: wss:;");
  });

  it('allows unsafe-eval only in dev and in the coverage-instrumented build', async () => {
    for (const env of [
      { NODE_ENV: 'development' as const, CYPRESS_COVERAGE: undefined },
      { NODE_ENV: 'production' as const, CYPRESS_COVERAGE: '1' },
    ]) {
      const headers = await headersFor({ ...env });
      const csp = headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
      expect(csp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.posthog.com;");
    }
  });
});

describe('next.config redirects', () => {
  it('permanently redirects retired routes to their replacements', async () => {
    const { redirects: loadRedirects } = nextConfig;
    if (loadRedirects === undefined) throw new Error('next.config has no redirects()');
    const redirects = await loadRedirects();
    expect(redirects).toEqual([
      { source: '/api-keys', destination: '/recipes', permanent: true },
      { source: '/posts/history', destination: '/posts', permanent: true },
      { source: '/experiments', destination: '/personas', permanent: false },
      { source: '/metrics', destination: '/personas', permanent: false },
      { source: '/accounts', destination: '/personas#networks', permanent: false },
      { source: '/prompts', destination: '/recipes#prompts', permanent: false },
      { source: '/personas/:id/:step(prompts|identidade|personalidade|roteiros|contas|resultados)', destination: '/personas/:id', permanent: false },
      { source: '/personas/:id/edit', destination: '/personas/:id', permanent: false },
      {
        source: '/persona',
        has: [{ type: 'query', key: 'edit', value: '(?<id>[^&]+)' }],
        destination: '/personas/:id',
        permanent: false,
      },
    ]);
  });

  it('captures only the edit id from the legacy persona query', async () => {
    const { redirects: loadRedirects } = nextConfig;
    if (loadRedirects === undefined) throw new Error('next.config has no redirects()');
    const redirects = await loadRedirects();
    const legacy = redirects.find((redirect) => redirect.source === '/persona');
    const condition = legacy?.has?.[0];
    if (condition?.type !== 'query' || condition.value === undefined) throw new Error('legacy persona redirect has no query condition');
    const pattern = new RegExp(`^${condition.value}$`);
    expect(pattern.exec('11111111-2222-4333-8444-555555555555')?.groups?.id).toBe('11111111-2222-4333-8444-555555555555');
    expect(pattern.exec('abc&foo=bar')).toBeNull();
    expect(pattern.exec('')).toBeNull();
  });
});

describe('next.config images', () => {
  it('allows every host the providers serve account avatars from', () => {
    const hosts = (nextConfig.images?.remotePatterns ?? []).map((pattern) => pattern.hostname);
    expect(hosts).not.toContain('127.0.0.1');
    for (const host of [
      'yt3.ggpht.com',
      'yt3.googleusercontent.com',
      'lh3.googleusercontent.com',
      '**.cdninstagram.com',
      '**.fbcdn.net',
      'cdn.bsky.app',
      'media.licdn.com',
      '**.media.tumblr.com',
      'blogger.googleusercontent.com',
      '**.bp.blogspot.com',
      'cdn.hashnode.com',
    ]) {
      expect(hosts).toContain(host);
    }
  });
});

describe('next.config server-only packages', () => {
  it('resolves posthog-node to an empty module in the client bundle and keeps the other aliases', () => {
    expect(emptyServerOnlyPackages({ '@': '/app' })).toEqual({ '@': '/app', 'posthog-node': false });
  });

  it('aliases posthog-node away in the client and edge builds, never in the node server build', () => {
    const { webpack } = nextConfig;
    if (typeof webpack !== 'function') throw new Error('next.config has no webpack()');
    const build = (nextRuntime: 'nodejs' | 'edge' | undefined): unknown => {
      const config = { resolve: { alias: { '@': '/app' } } };
      return Reflect.apply(webpack, undefined, [config, { nextRuntime }]);
    };
    const emptied = { resolve: { alias: { '@': '/app', 'posthog-node': false } } };
    expect(build(undefined)).toEqual(emptied);
    expect(build('edge')).toEqual(emptied);
    expect(build('nodejs')).toEqual({ resolve: { alias: { '@': '/app' } } });
  });

  it('aliases posthog-node to an empty stub in Turbopack browser bundles, so next dev never externalizes node:fs into a client chunk', async () => {
    expect(nextConfig.turbopack?.resolveAlias).toEqual({
      'posthog-node': { browser: './lib/server-only-browser-stub.ts' },
    });
    const stub: Record<string, unknown> = await import('../lib/server-only-browser-stub');
    expect(stub.default).toBeNull();
    expect(stub).not.toHaveProperty('PostHog');
  });
});

describe('next.config agent rules', () => {
  it('keeps next dev from writing apps/web/AGENTS.md', () => {
    expect(nextConfig.agentRules).toBe(false);
  });
});
