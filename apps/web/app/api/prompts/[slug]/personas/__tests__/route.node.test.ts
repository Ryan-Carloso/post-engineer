import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireSupabaseSession = vi.hoisted(() => vi.fn());
const applyRateLimit = vi.hoisted(() => vi.fn(async (): Promise<Response | null> => null));
const findOwnUserPrompt = vi.hoisted(() => vi.fn());
const listPromptPersonas = vi.hoisted(() => vi.fn());
const setPromptPersonas = vi.hoisted(() => vi.fn());
const resolvePromptAccess = vi.hoisted(() => vi.fn());

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit,
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock('@/lib/prompt-key-access', () => ({ resolvePromptAccess }));
vi.mock('@/lib/api-error-reporting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-error-reporting')>()),
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
}));
vi.mock('@/lib/user-prompts', () => ({ findOwnUserPrompt }));
vi.mock('@/lib/persona-prompts', () => {
  class PersonaPromptStoreError extends Error {
    readonly cause: unknown;
    constructor(operation: string, cause: unknown) {
      super(operation);
      this.name = 'PersonaPromptStoreError';
      this.cause = cause;
    }
  }
  return { listPromptPersonas, setPromptPersonas, PersonaPromptStoreError };
});

import { GET, PUT } from '../route';
import { PromptPersonasResponseSchema } from '@/lib/contracts/prompts';
import { PersonaPromptStoreError } from '@/lib/persona-prompts';

const ALICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ANA = '11111111-1111-4111-8111-111111111111';
const BETO = '22222222-2222-4222-8222-222222222222';

function authenticatedAs(userId: string, extra: Record<string, unknown> = {}): void {
  requireSupabaseSession.mockResolvedValue({ auth: { userId, accessToken: 't', ...extra }, error: null });
}

function signedOut(): void {
  requireSupabaseSession.mockResolvedValue({
    auth: null,
    error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
  });
}

function request(method: string, body?: unknown, rawBody?: string): Request {
  const hasBody = body !== undefined || rawBody !== undefined;
  return new Request('https://post-engineer.test/api/prompts/my-prompt/personas', {
    method,
    headers: hasBody ? { authorization: 'Bearer pe_test', 'content-type': 'application/json' } : { authorization: 'Bearer pe_test' },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
}

function context(slug = 'my-prompt'): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

beforeEach(() => {
  requireSupabaseSession.mockReset();
  findOwnUserPrompt.mockReset();
  listPromptPersonas.mockReset();
  setPromptPersonas.mockReset();
  applyRateLimit.mockReset();
  applyRateLimit.mockResolvedValue(null);
  resolvePromptAccess.mockReset();
  resolvePromptAccess.mockResolvedValue('manage');
  findOwnUserPrompt.mockResolvedValue({ id: '99999999-9999-4999-8999-999999999999', slug: 'my-prompt' });
});

describe('GET /api/prompts/[slug]/personas', () => {
  it('returns every persona of the owner with its linked flag', async () => {
    authenticatedAs(ALICE);
    listPromptPersonas.mockResolvedValue([
      { id: ANA, name: 'Ana', linked: true },
      { id: BETO, name: 'Beto', linked: false },
    ]);
    const response = await GET(request('GET'), context());
    const body = (await response.json()) as unknown;
    expect(response.status).toBe(200);
    expect(PromptPersonasResponseSchema.safeParse(body).success).toBe(true);
    expect(listPromptPersonas).toHaveBeenCalledWith(expect.anything(), '99999999-9999-4999-8999-999999999999', ALICE);
  });

  it('answers 404 for a prompt that is not the caller own', async () => {
    authenticatedAs(ALICE);
    findOwnUserPrompt.mockResolvedValue(null);
    const response = await GET(request('GET'), context());
    expect(response.status).toBe(404);
    expect(listPromptPersonas).not.toHaveBeenCalled();
  });

  it('refuses a persona-scoped API key even when it may author prompts', async () => {
    authenticatedAs(ALICE, { isApiKey: true, personaIds: [ANA] });
    resolvePromptAccess.mockResolvedValue('author');
    const response = await GET(request('GET'), context());
    const body = (await response.json()) as { code?: string };
    expect(response.status).toBe(403);
    expect(body.code).toBe('PERSONA_SCOPE_DENIED');
    expect(listPromptPersonas).not.toHaveBeenCalled();
  });

  it('refuses a persona-scoped API key without the author permission', async () => {
    authenticatedAs(ALICE, { isApiKey: true, personaIds: [ANA] });
    resolvePromptAccess.mockResolvedValue('public');
    const response = await GET(request('GET'), context());
    expect(response.status).toBe(403);
  });

  it('requires authentication', async () => {
    signedOut();
    const response = await GET(request('GET'), context());
    expect(response.status).toBe(401);
  });

  it('answers 500 when the store fails, without leaking the cause', async () => {
    authenticatedAs(ALICE);
    listPromptPersonas.mockRejectedValue(new PersonaPromptStoreError('list links', new Error('boom')));
    const response = await GET(request('GET'), context());
    const body = (await response.json()) as { error?: string };
    expect(response.status).toBe(500);
    expect(body.error).not.toContain('boom');
  });
});

describe('PUT /api/prompts/[slug]/personas', () => {
  it('replaces the set with the unique persona ids it was sent', async () => {
    authenticatedAs(ALICE);
    setPromptPersonas.mockResolvedValue({
      kind: 'saved',
      personas: [{ id: ANA, name: 'Ana', linked: true }],
    });
    const response = await PUT(request('PUT', { personaIds: [ANA, ANA, BETO] }), context());
    const body = (await response.json()) as unknown;
    expect(response.status).toBe(200);
    expect(PromptPersonasResponseSchema.safeParse(body).success).toBe(true);
    expect(setPromptPersonas).toHaveBeenCalledWith(expect.anything(), ALICE, 'my-prompt', [ANA, BETO]);
  });

  it('accepts an empty set, which unlinks every persona', async () => {
    authenticatedAs(ALICE);
    setPromptPersonas.mockResolvedValue({ kind: 'saved', personas: [] });
    const response = await PUT(request('PUT', { personaIds: [] }), context());
    expect(response.status).toBe(200);
    expect(setPromptPersonas).toHaveBeenCalledWith(expect.anything(), ALICE, 'my-prompt', []);
  });

  it('answers 404 when the prompt is not the caller own', async () => {
    authenticatedAs(ALICE);
    setPromptPersonas.mockResolvedValue({ kind: 'not_found' });
    const response = await PUT(request('PUT', { personaIds: [ANA] }), context());
    expect(response.status).toBe(404);
  });

  it('answers 400 when a persona is not the caller own', async () => {
    authenticatedAs(ALICE);
    setPromptPersonas.mockResolvedValue({ kind: 'unknown_persona' });
    const response = await PUT(request('PUT', { personaIds: [BETO] }), context());
    const body = (await response.json()) as { error?: string; code?: string };
    expect(response.status).toBe(400);
    expect(body.code).toBe('VALIDATION_FAILED');
  });

  it.each([
    ['a body that is not JSON', undefined, 'not json'],
    ['a missing personaIds', {}, undefined],
    ['a persona id that is not a uuid', { personaIds: ['ana'] }, undefined],
    ['a number in the persona list', { personaIds: [1] }, undefined],
    ['more personas than the cap', { personaIds: Array.from({ length: 51 }, () => ANA) }, undefined],
    ['an unknown field', { personaIds: [], extra: true }, undefined],
  ])('answers 400 for %s before touching the store', async (_label, body, rawBody) => {
    authenticatedAs(ALICE);
    const response = await PUT(request('PUT', body, rawBody), context());
    expect(response.status).toBe(400);
    expect(setPromptPersonas).not.toHaveBeenCalled();
  });

  it('applies the write rate limit', async () => {
    authenticatedAs(ALICE);
    applyRateLimit.mockResolvedValue(NextResponse.json({ success: false }, { status: 429 }));
    const response = await PUT(request('PUT', { personaIds: [] }), context());
    expect(response.status).toBe(429);
    expect(setPromptPersonas).not.toHaveBeenCalled();
  });

  it('answers 500 when the store fails, without leaking the cause', async () => {
    authenticatedAs(ALICE);
    setPromptPersonas.mockRejectedValue(new PersonaPromptStoreError('set', new Error('boom')));
    const response = await PUT(request('PUT', { personaIds: [ANA] }), context());
    const body = (await response.json()) as { error?: string };
    expect(response.status).toBe(500);
    expect(body.error).not.toContain('boom');
  });
});
