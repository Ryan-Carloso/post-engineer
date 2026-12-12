import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { verifyWakeupSignature } from '@/lib/dispatch/signature';
import { fireSlotWakeup } from '../native-fire/tasks';

const SLOT_ID = 'a11c0f00-0000-4000-8000-0000000000a6';
const SECRET = 'e2e-wakeup-signing-secret';
const VERSION = 4;

interface SeenRequest {
  method: string;
  path: string;
  query: string;
  headers: IncomingMessage['headers'];
  body: string;
}

let server: Server;
let baseUrl = '';
let seen: SeenRequest[] = [];
let versionAnswer: unknown = [{ dispatch_version: VERSION }];

function json(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString('utf8');
}

async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const body = await readBody(request);
  seen.push({ method: request.method ?? 'GET', path: url.pathname, query: url.search, headers: request.headers, body });
  if (url.pathname === '/rest/v1/scheduled_posts') {
    json(response, 200, versionAnswer);
    return;
  }
  if (url.pathname === '/api/internal/publish-slot' && request.method === 'POST') {
    const timestamp = request.headers['x-wakeup-timestamp'];
    const signature = request.headers['x-wakeup-signature'];
    const check = verifyWakeupSignature({
      secret: SECRET,
      timestamp: typeof timestamp === 'string' ? timestamp : null,
      signature: typeof signature === 'string' ? signature : null,
      rawBody: body,
      now: new Date(),
    });
    if (!check.ok) {
      json(response, 401, { error: `wake-up signature ${check.reason}` });
      return;
    }
    json(response, 200, { outcome: 'access_lapsed' });
    return;
  }
  json(response, 404, { message: `no route ${url.pathname}` });
}

function fireEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    NEXT_PUBLIC_SUPABASE_URL: baseUrl,
    SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    NEXT_PUBLIC_APP_URL: baseUrl,
    WAKEUP_SIGNING_SECRET: SECRET,
    ...overrides,
  };
}

beforeAll(async () => {
  server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => json(response, 500, { message: String(error) }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the fire test server has no port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error === undefined ? resolve() : reject(error))));
});

beforeEach(() => {
  seen = [];
  versionAnswer = [{ dispatch_version: VERSION }];
});

describe('the native wake-up fire task', () => {
  it('signs the fire with the version the slot carries and returns the answer', async () => {
    const answer = await fireSlotWakeup(SLOT_ID, fireEnv());

    expect(answer).toEqual({ status: 200, outcome: 'access_lapsed' });
    const read = seen.find((request) => request.path === '/rest/v1/scheduled_posts');
    expect(read?.query).toContain('select=dispatch_version');
    const fire = seen.find((request) => request.path === '/api/internal/publish-slot');
    expect(fire?.headers['x-wakeup-signature']).toEqual(expect.any(String));
    expect(JSON.parse(fire?.body ?? '{}')).toMatchObject({ key: `slot:${SLOT_ID}`, version: VERSION });
  });

  it('answers whatever the route answers, including a refusal', async () => {
    const answer = await fireSlotWakeup(SLOT_ID, fireEnv({ WAKEUP_SIGNING_SECRET: 'another-secret' }));

    expect(answer).toEqual({ status: 401, outcome: null });
  });

  it('refuses a slot id, a version it cannot read and a remote stack', async () => {
    await expect(fireSlotWakeup('slot-1', fireEnv())).rejects.toThrow(/needs a slot id/);
    versionAnswer = [{ dispatch_version: 'soon' }];
    await expect(fireSlotWakeup(SLOT_ID, fireEnv())).rejects.toThrow(/carries no dispatch version/);
    await expect(fireSlotWakeup(SLOT_ID, fireEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co' }))).rejects.toThrow(
      /only reads a local Supabase stack/,
    );
    await expect(fireSlotWakeup(SLOT_ID, fireEnv({ WAKEUP_SIGNING_SECRET: '' }))).rejects.toThrow(
      /WAKEUP_SIGNING_SECRET is not set/,
    );
  });
});
