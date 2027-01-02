import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { decryptTokens } from '@/lib/token-crypto';
import { readSeededSlot, seedNativeScenario, setE2EAccess } from '../native-seed/tasks';
import { SEED_KEEPER_SLOT_ID, seedScenarioOf } from '../native-seed/rows';

const EMAIL = 'native-e2e@post-engineer.test';
const USER_ID = '5f9d0a3b-0000-4000-8000-00000000e2e9';
const TOKEN_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

interface SeenRequest {
  method: string;
  path: string;
  query: string;
  body: Record<string, unknown>;
}

let server: Server;
let baseUrl = '';
let seen: SeenRequest[] = [];

function json(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  const text = Buffer.concat(chunks).toString('utf8');
  const parsed: unknown = text === '' ? {} : JSON.parse(text);
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
}

async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const body = await readBody(request);
  seen.push({ method: request.method ?? 'GET', path: url.pathname, query: url.search, body });
  if (url.pathname === '/auth/v1/admin/users') {
    json(response, 200, { users: [{ id: USER_ID, email: EMAIL }, { id: 'other', email: 'someone@else.test' }] });
    return;
  }
  if (url.pathname.startsWith('/rest/v1/scheduled_posts') && request.method === 'GET') {
    json(response, 200, [
      {
        id: seedScenarioOf('edit').slotId,
        status: 'ready',
        slot_at: '2031-05-06T12:00:00.000Z',
        dispatch_at: '2031-05-06T11:45:00.000Z',
        publish_outcomes: [{ provider: 'facebook', accountId: 'page-1', status: 'out_of_sync', native: { network: 'facebook' } }],
      },
    ]);
    return;
  }
  if (url.pathname === '/rest/v1/user_profiles') {
    json(response, 204, null);
    return;
  }
  if (url.pathname.startsWith('/rest/v1/')) {
    json(response, 201, null);
    return;
  }
  json(response, 404, { message: `no route ${url.pathname}` });
}

function seedEnv(url: string): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    NEXT_PUBLIC_SUPABASE_URL: url,
    SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    E2E_TEST_EMAIL: EMAIL,
    TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
  };
}

beforeAll(async () => {
  server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => json(response, 500, { message: String(error) }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the seed test server has no port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error === undefined ? resolve() : reject(error))));
});

describe('the native E2E seed script', () => {
  it('upserts the persona, accounts, schedule and slots of a scenario', async () => {
    seen = [];
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', TOKEN_KEY);
    const result = await seedNativeScenario('edit', seedEnv(baseUrl));
    vi.unstubAllEnvs();

    expect(result).toMatchObject({ scenario: 'edit', slotId: seedScenarioOf('edit').slotId });
    expect(result.rows).toBe(10);

    const writes = seen.filter((request) => request.method === 'POST');
    expect(writes.map((request) => request.path)).toEqual([
      '/rest/v1/personas',
      '/rest/v1/social_accounts',
      '/rest/v1/social_accounts',
      '/rest/v1/social_accounts',
      '/rest/v1/persona_default_accounts',
      '/rest/v1/persona_default_accounts',
      '/rest/v1/persona_default_accounts',
      '/rest/v1/schedules',
      '/rest/v1/scheduled_posts',
      '/rest/v1/scheduled_posts',
    ]);
    expect(writes[0]?.query).toBe('?on_conflict=id');
    expect(writes[0]?.body.user_id).toBe(USER_ID);
    expect(writes[7]?.body.persona_id).toBe(writes[0]?.body.id);
    expect(writes[9]?.body.id).toBe(seedScenarioOf('edit').slotId);
    expect(writes[8]?.body.id).toBe(SEED_KEEPER_SLOT_ID);
  });

  it('writes tokens the app itself can decrypt', async () => {
    seen = [];
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', TOKEN_KEY);
    await seedNativeScenario('delete', seedEnv(baseUrl));
    const account = seen.find((request) => request.path === '/rest/v1/social_accounts');
    const encrypted = account?.body.encrypted_tokens;
    expect(typeof encrypted).toBe('string');
    const tokens =
      typeof encrypted === 'string'
        ? decryptTokens(encrypted, {
          purpose: 'social-account-tokens',
          userId: USER_ID,
          provider: 'youtube',
          accountId: 'UC-e2e-native-youtube',
        })
        : null;
    vi.unstubAllEnvs();

    expect(tokens).toMatchObject({ access_token: 'fake-youtube-access-token', token_type: 'Bearer' });
    expect(typeof tokens?.expiry_date).toBe('number');
  });

  it('only seeds a local Supabase stack', async () => {
    await expect(seedNativeScenario('edit', seedEnv('https://project.supabase.co'))).rejects.toThrow(
      /only touches a local Supabase stack/,
    );
  });

  it('refuses a scenario it does not know', async () => {
    await expect(seedNativeScenario('nope', seedEnv(baseUrl))).rejects.toThrow(/unknown native seed scenario nope/);
  });

  it('needs a scenario name and the Supabase environment', async () => {
    await expect(seedNativeScenario(undefined, seedEnv(baseUrl))).rejects.toThrow(/needs a scenario name/);
    await expect(seedNativeScenario('edit', { NODE_ENV: 'test' })).rejects.toThrow(/NEXT_PUBLIC_SUPABASE_URL is not set/);
  });

  it('reads back the outcomes and the alarm of a seeded slot', async () => {
    seen = [];
    const slot = await readSeededSlot(seedScenarioOf('edit').slotId, seedEnv(baseUrl));
    expect(slot).toEqual({
      id: seedScenarioOf('edit').slotId,
      status: 'ready',
      slotAt: '2031-05-06T12:00:00.000Z',
      dispatchAt: '2031-05-06T11:45:00.000Z',
      outcomes: [
        { provider: 'facebook', accountId: 'page-1', status: 'out_of_sync', native: 'facebook', nextEventAt: null },
      ],
    });
    expect(seen[0]?.path).toBe('/rest/v1/scheduled_posts');
    expect(seen[0]?.query).toContain('id=eq.');
    expect(seen[0]?.query).toContain('dispatch_at');
  });

  it('refuses to read a slot without an id', async () => {
    await expect(readSeededSlot('', seedEnv(baseUrl))).rejects.toThrow(/needs a slot id/);
  });

  it('refuses to read a slot off a local Supabase stack', async () => {
    await expect(
      readSeededSlot(seedScenarioOf('edit').slotId, seedEnv('https://project.supabase.co')),
    ).rejects.toThrow(/only touches a local Supabase stack/);
  });

  it('moves the access of the E2E user through the profile row', async () => {
    seen = [];
    const result = await setE2EAccess({ until: '2020-01-01T00:00:00Z' }, seedEnv(baseUrl));

    expect(result).toEqual({ userId: USER_ID, accessUntil: '2020-01-01T00:00:00Z' });
    const patch = seen.find((request) => request.method === 'PATCH');
    expect(patch?.path).toBe('/rest/v1/user_profiles');
    expect(patch?.query).toBe(`?id=eq.${USER_ID}`);
    expect(patch?.body).toEqual({ access_until: '2020-01-01T00:00:00Z' });
  });

  it('refuses an access change without an instant or off a local stack', async () => {
    await expect(setE2EAccess({ until: 'soon' }, seedEnv(baseUrl))).rejects.toThrow(/needs an until instant/);
    await expect(setE2EAccess('2020-01-01T00:00:00Z', seedEnv(baseUrl))).rejects.toThrow(/needs an until instant/);
    await expect(setE2EAccess({ until: '2020-01-01T00:00:00Z' }, seedEnv('https://project.supabase.co'))).rejects.toThrow(
      /only touches a local Supabase stack/,
    );
  });
});
