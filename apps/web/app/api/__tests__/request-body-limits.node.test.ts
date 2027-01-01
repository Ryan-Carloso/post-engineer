import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signWakeupBody } from '@/lib/dispatch/signature';
import { applyRateLimit } from '@/lib/rate-limit';
import { findRepoRoot } from '@/test/repo-root';

const session = vi.hoisted(() => ({ auth: { userId: 'user-1' }, error: null }));
vi.mock('@/lib/request-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/request-auth')>()),
  requireSupabaseSession: vi.fn(async () => session),
  requireWebSession: vi.fn(async () => session),
}));
vi.mock('@/lib/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/access')>()),
  assertAccessActive: vi.fn(async () => null),
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), generateLogId: () => 'log-1' },
}));
vi.mock('@/lib/whop/whop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/whop/whop-client')>()),
  whopConfig: vi.fn(() => ({ webhookSecret: 'secret' })),
}));

const APP_ROOT = join(findRepoRoot(import.meta.url), 'apps/web/app');
const BODY_EXPORT = /export (?:const|async function) (POST|PUT|PATCH)\b/g;
const BODY_READ = /\b(?:readRequest(?:Json|Form)|readBounded(?:Json|Form|Text)|parseConnectFields|parseWhopBody|parseBlogSelectionBody|readJsonBody|readWakeupFire|answerWakeupFire)\(/;

const ANSWERED_400_BEFORE = [join('api', 'persona', 'bible', 'route.ts'), join('api', 'persona', 'identity-card', 'route.ts')];

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

const ROUTES = ['api', 'oauth'].flatMap((dir) =>
  readdirSync(join(APP_ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('route.ts'))
    .map((file) => join(dir, file))
    .sort()
    .map((file) => ({ file, text: readFileSync(join(APP_ROOT, file), 'utf8') }))
    .filter(({ file, text }) => BODY_READ.test(text) && !ANSWERED_400_BEFORE.includes(file))
    .flatMap(({ file, text }) => [...text.matchAll(BODY_EXPORT)].map((match) => [match[1], file] as const)),
);

const ID = '00000000-0000-4000-8000-000000000001';
const PARAMS = { id: ID, slotId: ID, uploadId: ID, slug: 'a-prompt', version: '1' };
const CHUNK = new Uint8Array(64 * 1024).fill(120);
const CHUNKS = 48;

function endlessRequest(
  method: string,
  file: string,
  headers: Record<string, string> = {},
): { request: NextRequest; sentChunks: () => number } {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (sent === CHUNKS) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(CHUNK);
      },
    },
    { highWaterMark: 0 },
  );
  const path = file.replace(/\/route\.ts$/, '').replace(/\[(\w+)\]/g, ID);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const request = new NextRequest(`https://app.example/${path}?personaId=${ID}`, {
    method,
    headers: {
      'content-type': 'application/json',
      origin: 'https://app.example',
      'x-wakeup-timestamp': timestamp,
      'x-wakeup-signature': signWakeupBody('secret', timestamp, ''),
      'webhook-id': 'webhook-1',
      'webhook-timestamp': timestamp,
      'webhook-signature': 'v1,c2ln',
      ...headers,
    },
    body,
    duplex: 'half',
  });
  return { request, sentChunks: () => sent };
}

describe('the size of a request body', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example');
    vi.stubEnv('WAKEUP_URL', 'https://wakeup.example');
    vi.stubEnv('WAKEUP_API_TOKEN', 'token');
    vi.stubEnv('WAKEUP_SIGNING_SECRET', 'secret');
  });

  it('finds the routes', () => {
    expect(ROUTES.length).toBeGreaterThan(40);
  });

  it.each(ROUTES)('%s %s stops reading above its limit and answers 413', async (method, file) => {
    const route = (await import(join(APP_ROOT, file))) as Record<string, unknown>;
    const { request, sentChunks } = endlessRequest(method, file);
    const response = await (route[method] as Handler)(request, { params: Promise.resolve(PARAMS) });
    expect(response.status).toBe(413);
    expect(sentChunks()).toBeLessThan(CHUNKS / 2);
  });

  const OLD = String(Math.floor(Date.now() / 1000) - 3600);

  it.each([
    ['api/internal/publish-slot/route.ts', { 'x-wakeup-timestamp': OLD }, 401],
    ['api/internal/publish-slot/route.ts', { 'x-wakeup-signature': 'not-hex', 'x-wakeup-timestamp': 'x' }, 401],
    ['api/whop/webhook/route.ts', { 'webhook-timestamp': OLD }, 401],
  ])('%s reads nothing when the signature headers are old or broken', async (file, headers, status) => {
    const route = (await import(join(APP_ROOT, file))) as { POST: Handler };
    const { request, sentChunks } = endlessRequest('POST', file, headers);
    expect((await route.POST(request, { params: Promise.resolve(PARAMS) })).status).toBe(status);
    expect(sentChunks()).toBe(0);
  });

  it('applies the rate limit of publish-existing before it reads the body', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ success: false }, { status: 429 }));
    const { request, sentChunks } = endlessRequest('POST', 'api/media/publish-existing/route.ts');
    const { POST } = await import('@/app/api/media/publish-existing/route');
    expect((await POST(request)).status).toBe(429);
    expect(sentChunks()).toBe(0);
  });
});
