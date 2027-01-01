import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const auth = vi.hoisted(() => ({ getClaims: vi.fn(), getSession: vi.fn(), getUser: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({ auth })) }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => {
    throw new Error('reached the database with a session that ended');
  }),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));

const API_ROOT = join(findRepoRoot(import.meta.url), 'apps/web/app/api');
const WRITE_EXPORT = /export (?:const|async function) (POST|PUT|PATCH|DELETE)\b/g;
const WITHOUT_USER_SESSION = [
  /^internal\//,
  /^auth\/reset-password\//,
  /^live\/pairing\/exchange\//,
  /^logout\//,
  /^whop\/webhook\//,
];

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

function routeFiles(): string[] {
  return readdirSync(API_ROOT, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('route.ts'))
    .filter((file) => !WITHOUT_USER_SESSION.some((pattern) => pattern.test(file)))
    .sort();
}

const WRITES = routeFiles().flatMap((file) =>
  [...readFileSync(join(API_ROOT, file), 'utf8').matchAll(WRITE_EXPORT)].map((match) => [match[1], file] as const),
);

const ID = '00000000-0000-4000-8000-000000000001';
const PARAMS = { id: ID, slotId: ID, uploadId: ID, slug: 'a-prompt', version: '1' };

beforeEach(() => {
  vi.clearAllMocks();
  auth.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
  auth.getSession.mockResolvedValue({ data: { session: { access_token: 'token' } }, error: null });
  auth.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthApiError', status: 403 } });
});

describe('routes that change data, called with a session that ended', () => {
  it('finds the routes', () => {
    expect(WRITES.length).toBeGreaterThan(50);
  });

  it.each(WRITES)('%s %s answers 401', async (method, file) => {
    const route = (await import(join(API_ROOT, file))) as Record<string, unknown>;
    const path = file.replace(/\/route\.ts$/, '').replace(/\[(\w+)\]/g, ID);
    const response = await (route[method] as Handler)(
      new NextRequest(`https://app.example/api/${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(method === 'DELETE' ? {} : { body: '{}' }),
      }),
      { params: Promise.resolve(PARAMS) },
    );
    expect(response.status).toBe(401);
  });
});
