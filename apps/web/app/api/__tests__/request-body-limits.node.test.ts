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
vi.mock('@/lib/oauth/keys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/oauth/keys')>()),
  getOAuthKeys: vi.fn(async () => ({})),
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

const MALFORMED: ReadonlyArray<[method: string, file: string, error: string, field: string | undefined]> = [
  ['POST', 'api/account/connect-url/route.ts', 'invalid_json_body', undefined],
  ['POST', 'api/account/connect/confirm/route.ts', 'Request validation failed.', 'body'],
  ['PATCH', 'api/api-keys/[id]/route.ts', 'Body must be valid JSON.', 'body'],
  ['POST', 'api/api-keys/route.ts', 'Body must be valid JSON.', 'body'],
  ['POST', 'api/auth/reset-password/route.ts', 'A valid email is required.', 'email'],
  ['POST', 'api/blogger-connect/select/route.ts', 'Request validation failed.', 'body'],
  ['POST', 'api/bluesky-connect/route.ts', 'Invalid JSON payload.', 'body'],
  ['POST', 'api/comment-notices/seen/route.ts', 'A comment notice id is required.', 'noticeId'],
  ['POST', 'api/connected-apps/disconnect/route.ts', 'clientId is required.', 'clientId'],
  ['POST', 'api/devto-connect/route.ts', 'Invalid JSON payload.', 'body'],
  ['POST', 'api/ghost-connect/route.ts', 'Invalid JSON payload.', 'body'],
  ['POST', 'api/hashnode-connect/publications/route.ts', 'Invalid JSON payload.', 'body'],
  ['POST', 'api/hashnode-connect/route.ts', 'Invalid JSON payload.', 'body'],
  ['POST', 'api/mastodon-connect/start/route.ts', 'Request body must be valid JSON.', 'instance'],
  ['POST', 'api/media/publish-existing/route.ts', 'Invalid JSON payload.', undefined],
  ['POST', 'api/persona/photo-upload-url/route.ts', 'A JSON body with contentType and sizeBytes is required.', 'contentType'],
  ['PUT', 'api/persona/publishing-accounts/route.ts', 'Request body must be valid JSON.', 'accounts'],
  ['POST', 'api/persona/route.ts', 'Invalid multipart payload.', 'body'],
  ['PATCH', 'api/persona/route.ts', 'Invalid multipart payload.', 'body'],
  ['POST', 'api/pinterest/boards/route.ts', 'Invalid input: expected object, received null', ''],
  ['PUT', 'api/pinterest/boards/route.ts', 'Invalid input: expected object, received null', ''],
  ['PUT', 'api/prompts/[slug]/personas/route.ts', 'Request body must be valid JSON.', 'body'],
  ['PATCH', 'api/prompts/[slug]/route.ts', 'Request body must be valid JSON.', 'body'],
  ['POST', 'api/prompts/[slug]/versions/[version]/restore/route.ts', 'Request body must be valid JSON.', 'body'],
  ['POST', 'api/prompts/route.ts', 'Request body must be valid JSON.', 'body'],
  ['POST', 'api/schedule/attention/dismiss-batch/route.ts', 'A list of slot, provider, account and failure code items is required.', 'items'],
  ['POST', 'api/schedule/attention/mute/route.ts', 'A network, an account, a failure code that clears on its own and the muted state are required.', 'body'],
  ['POST', 'api/schedule/slots/[slotId]/native/resync/route.ts', 'Request body must be valid JSON.', 'body'],
  ['POST', 'api/schedule/slots/[slotId]/replace-media/route.ts', 'Request body must be valid JSON.', 'body'],
  ['PATCH', 'api/schedule/slots/[slotId]/route.ts', 'Request body must be valid JSON.', 'body'],
  ['POST', 'api/telegram-connect/route.ts', 'Invalid JSON payload.', 'body'],
  ['POST', 'api/threespeak-connect/route.ts', 'Invalid JSON payload.', 'body'],
  ['PUT', 'api/tool-config/route.ts', 'Request body must be valid JSON.', 'config'],
  ['POST', 'api/tumblr-connect/select/route.ts', 'Request validation failed.', 'body'],
  ['POST', 'api/videos/publish-by-id/route.ts', 'A JSON body with uploadId, provider and accountIds is required.', 'uploadId'],
  ['POST', 'api/videos/upload-url/route.ts', 'A JSON body with contentType and sizeBytes is required.', 'contentType'],
  ['POST', 'api/whop/checkout-links/route.ts', ': Invalid input: expected object, received null', 'body'],
  ['POST', 'api/whop/connect/route.ts', ': Invalid input: expected object, received null', 'body'],
  ['POST', 'api/whop/disconnect/route.ts', ': Invalid input: expected object, received null', 'body'],
  ['POST', 'api/whop/pick-variant/route.ts', ': Invalid input: expected object, received null', 'body'],
  ['POST', 'api/whop/products/route.ts', ': Invalid input: expected object, received null', 'body'],
  ['POST', 'api/wordpress-connect/route.ts', 'Invalid JSON payload.', 'body'],
  ['POST', 'oauth/approve/route.ts', 'Invalid form body.', undefined],
  ['POST', 'oauth/register/route.ts', 'Request body must be JSON.', undefined],
  ['POST', 'oauth/token/route.ts', 'invalid_request', undefined],
];

async function call(method: string, file: string, request: NextRequest): Promise<Response> {
  const route = (await import(join(APP_ROOT, file))) as Record<string, unknown>;
  return (route[method] as Handler)(request, { params: Promise.resolve(PARAMS) });
}

function requestWith(method: string, file: string, body: BodyInit, contentType: string | null): NextRequest {
  const path = file.replace(/\/route\.ts$/, '').replace(/\[(\w+)\]/g, ID);
  const headers = new Headers({ origin: 'https://app.example' });
  if (contentType !== null) headers.set('content-type', contentType);
  return new NextRequest(`https://app.example/${path}?personaId=${ID}`, { method, headers, body });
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

  it.each(MALFORMED)('%s %s answers 400 and says what it needs when the body cannot be read', async (method, file, error, field) => {
    const response = await call(method, file, requestWith(method, file, '{', 'application/json'));
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; field?: string };
    expect({ error: body.error, field: body.field }).toEqual({ error, field });
  });

  it('says how many bytes a body may have', async () => {
    const { request } = endlessRequest('PATCH', 'api/schedule/slots/[slotId]/route.ts');
    const response = await call('PATCH', 'api/schedule/slots/[slotId]/route.ts', request);
    expect(await response.json()).toMatchObject({ error: 'Request body must be at most 524288 bytes.', field: 'body' });
  });

  it.each(['null', '[]', '"text"', '{'])('refuses the token request %s as invalid_request', async (body) => {
    const response = await call('POST', 'oauth/token/route.ts', requestWith('POST', 'oauth/token/route.ts', body, 'application/json'));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request' });
  });

  it('reads the same fields of a token request from JSON and from a form, and only the text ones', async () => {
    const file = 'oauth/token/route.ts';
    const fields = { grant_type: 'refresh_token' };
    const requests = [
      requestWith('POST', file, JSON.stringify({ ...fields, refresh_token: 1 }), 'application/json'),
      requestWith('POST', file, new URLSearchParams(fields).toString(), 'application/x-www-form-urlencoded'),
      requestWith('POST', file, new URLSearchParams({ grant_type: 'password' }).toString(), 'application/x-www-form-urlencoded'),
    ];
    const answers = await Promise.all(requests.map(async (request) => (await call('POST', file, request)).json()));
    const missingToken = { error: 'invalid_grant', error_description: 'refresh_token is required.' };
    expect(answers).toEqual([missingToken, missingToken, { error: 'unsupported_grant_type' }]);
  });
});
