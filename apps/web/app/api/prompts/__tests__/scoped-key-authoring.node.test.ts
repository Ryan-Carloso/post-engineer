import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireSupabaseSession = vi.hoisted(() => vi.fn());
const holder = vi.hoisted(() => ({ db: null as unknown }));
const loggerError = vi.hoisted(() => vi.fn());

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => holder.db }));
vi.mock('@/lib/logger', () => ({ logger: { error: loggerError, warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api-error-reporting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-error-reporting')>()),
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
}));

import { GET as listPrompts, POST as createPrompt } from '../route';
import { GET as getPrompt, PATCH as patchPrompt, DELETE as deletePrompt } from '../[slug]/route';
import { GET as listVersions } from '../[slug]/versions/route';
import { POST as restoreVersion } from '../[slug]/versions/[version]/restore/route';
import { createFakeUserPromptsDb, type FakeUserPromptsDb } from '@/lib/__tests__/support/fake-user-prompts-db';

const ALICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PERSONA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const KEY = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

interface Setup {
  db: FakeUserPromptsDb;
}

function setup(
  personaIds: string[] | null,
  seed: Parameters<typeof createFakeUserPromptsDb>[0] = [],
): Setup {
  const db = createFakeUserPromptsDb(seed);
  holder.db = db.client;
  requireSupabaseSession.mockResolvedValue({
    auth: { userId: ALICE, accessToken: 't', isApiKey: true, keyId: KEY, personaIds },
    error: null,
  });
  return { db };
}

const mine = { owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'first text' };

function request(path: string, method = 'GET', body?: unknown): Request {
  return new Request(`https://post-engineer.test${path}`, {
    method,
    headers: { authorization: 'Bearer pe_test', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const slug = (value: string): { params: Promise<{ slug: string }> } => ({ params: Promise.resolve({ slug: value }) });

const create = (): Promise<Response> =>
  createPrompt(request('/api/prompts', 'POST', { title: 'New prompt', prompt: 'text' }));

describe('persona-scoped API key', () => {
  beforeEach(() => {
    loggerError.mockReset();
  });

  it('creates a prompt owned by the account without reading per-persona grants', async () => {
    const { db } = setup([PERSONA]);
    const response = await create();
    expect(response.status).toBe(201);
    expect(db.rows).toEqual([expect.objectContaining({ owner_id: ALICE, slug: 'new-prompt', visibility: 'private' })]);
  });

  it('lists and reads the account own private prompts, never another account private one', async () => {
    setup([PERSONA], [mine, { owner_id: BOB, slug: 'bobs', title: 'Bobs', body: 'secret' }]);
    const list = (await (await listPrompts(request('/api/prompts'))).json()) as { prompts: Array<{ slug: string; source: string }> };
    expect(list.prompts).toEqual([expect.objectContaining({ slug: 'mine', source: 'own' })]);
    expect((await getPrompt(request('/api/prompts/mine'), slug('mine'))).status).toBe(200);
    expect((await getPrompt(request('/api/prompts/bobs'), slug('bobs'))).status).toBe(404);
  });

  it('edits an own prompt, reads its history and restores an old text', async () => {
    const { db } = setup([PERSONA], [mine]);
    expect((await patchPrompt(request('/api/prompts/mine', 'PATCH', { prompt: 'second text' }), slug('mine'))).status).toBe(200);
    expect(db.rows[0].body).toBe('second text');
    expect((await listVersions(request('/api/prompts/mine/versions'), slug('mine'))).status).toBe(200);
    const restored = await restoreVersion(request('/api/prompts/mine/versions/1/restore', 'POST', { expectedCurrentVersion: 2 }), {
      params: Promise.resolve({ slug: 'mine', version: '1' }),
    });
    expect(restored.status).not.toBe(403);
  });

  it('cannot delete a prompt', async () => {
    const { db } = setup([PERSONA], [mine]);
    const response = await deletePrompt(request('/api/prompts/mine', 'DELETE'), slug('mine'));
    expect(response.status).toBe(403);
    expect(db.rows).toHaveLength(1);
    expect(db.queries).toEqual([]);
  });
});

describe('API key without personas', () => {
  beforeEach(() => {
    loggerError.mockReset();
  });

  it('cannot create or edit, and does not see private prompts', async () => {
    const { db } = setup([], [mine]);
    expect((await create()).status).toBe(403);
    expect((await patchPrompt(request('/api/prompts/mine', 'PATCH', { prompt: 'x' }), slug('mine'))).status).toBe(403);
    expect(db.queries).toEqual([]);
    expect((await getPrompt(request('/api/prompts/mine'), slug('mine'))).status).toBe(404);
    expect(db.rows[0].body).toBe('first text');
  });
});
