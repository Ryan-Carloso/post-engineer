import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(), debug: vi.fn() },
}));

import { requireSupabaseSession } from '@/lib/request-auth';
import {
  parsePipelineTarget,
  pipelineCaller,
  pipelineSlugFromQuery,
  readJsonObject,
  requireItemId,
  requireNodeId,
  requirePersona,
  unknownField,
} from '@/lib/persona-pipeline-request';

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const caller = { userId: 'user-1', personaIds: null, machine: false };

async function bodyOf(response: NextResponse): Promise<{ error?: string; field?: string; code?: string }> {
  return response.json() as Promise<{ error?: string; field?: string; code?: string }>;
}

describe('pipeline request guards', () => {
  beforeEach(() => {
    vi.mocked(requireSupabaseSession).mockReset();
  });

  it('returns the session caller and a 401 when the session is missing', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [PERSONA_ID] },
      error: null,
    } as never);
    const request = new Request('http://localhost/api/pipeline/claim', { method: 'POST' });
    await expect(pipelineCaller(request, 'POST /api/pipeline/claim')).resolves.toEqual({
      userId: 'user-1',
      personaIds: [PERSONA_ID],
      machine: true,
    });

    const denied = NextResponse.json({ success: false, error: 'nope' }, { status: 401 });
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: denied } as never);
    await expect(pipelineCaller(request, 'POST /api/pipeline/claim')).resolves.toBe(denied);

    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: null } as never);
    const fallback = await pipelineCaller(request, 'POST /api/pipeline/claim');
    expect(fallback).toBeInstanceOf(NextResponse);
    if (!(fallback instanceof NextResponse)) return;
    expect(fallback.status).toBe(401);
    await expect(bodyOf(fallback)).resolves.toMatchObject({ error: 'Authentication required.' });
  });

  it('fails closed when an API key auth carries no persona scope', async () => {
    const request = new Request('http://localhost/api/pipeline/claim', { method: 'POST' });
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true },
      error: null,
    } as never);
    await expect(pipelineCaller(request, 'POST /api/pipeline/claim')).resolves.toEqual({
      userId: 'user-1',
      personaIds: [],
      machine: true,
    });

    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isOAuth: true },
      error: null,
    } as never);
    await expect(pipelineCaller(request, 'POST /api/pipeline/claim')).resolves.toEqual({
      userId: 'user-1',
      personaIds: null,
      machine: true,
    });
  });

  it('checks the persona id, the node id and the item id', async () => {
    expect(requirePersona(caller, PERSONA_ID, 'GET /api/persona/pipeline')).toBe(PERSONA_ID);
    const missing = requirePersona(caller, '', 'GET /api/persona/pipeline');
    expect(missing).toBeInstanceOf(NextResponse);
    if (!(missing instanceof NextResponse)) return;
    expect(missing.status).toBe(400);
    await expect(bodyOf(missing)).resolves.toMatchObject({ error: 'personaId is required.', field: 'personaId' });

    const malformed = requirePersona(caller, 'not-a-uuid', 'GET /api/persona/pipeline');
    if (!(malformed instanceof NextResponse)) throw new Error('expected a response');
    await expect(bodyOf(malformed)).resolves.toMatchObject({ error: 'personaId must be a UUID.', code: 'VALIDATION_FAILED' });

    const scoped = requirePersona({ ...caller, personaIds: ['22222222-2222-4222-8222-222222222222'] }, PERSONA_ID, 'GET /api/persona/pipeline');
    if (!(scoped instanceof NextResponse)) throw new Error('expected a response');
    expect(scoped.status).toBe(403);
    await expect(bodyOf(scoped)).resolves.toMatchObject({ error: 'This API key cannot access this persona.', code: 'PERSONA_SCOPE_DENIED' });

    expect(requireNodeId('approve-cut', 'POST /api/pipeline/claim')).toBe('approve-cut');
    const badNode = requireNodeId('has space', 'POST /api/pipeline/claim');
    if (!(badNode instanceof NextResponse)) throw new Error('expected a response');
    await expect(bodyOf(badNode)).resolves.toMatchObject({ error: 'nodeId must be a short id.', field: 'nodeId' });

    const itemId = '33333333-3333-4333-8333-333333333333';
    expect(requireItemId(itemId, 'POST /api/pipeline/submit')).toBe(itemId);
    const badItem = requireItemId('nope', 'POST /api/pipeline/submit');
    if (!(badItem instanceof NextResponse)) throw new Error('expected a response');
    await expect(bodyOf(badItem)).resolves.toMatchObject({ error: 'itemId must be a UUID.', field: 'itemId' });
  });

  it('reads a JSON object and names an unknown field', async () => {
    const route = 'POST /api/pipeline/claim';
    const ok = await readJsonObject(new Request('http://localhost/api/pipeline/claim', {
      method: 'POST',
      body: JSON.stringify({ personaId: PERSONA_ID }),
    }), route, 1000);
    expect(ok).toEqual({ personaId: PERSONA_ID });

    const broken = await readJsonObject(new Request('http://localhost/api/pipeline/claim', { method: 'POST', body: 'nope' }), route, 1000);
    if (!(broken instanceof NextResponse)) throw new Error('expected a response');
    await expect(bodyOf(broken)).resolves.toMatchObject({ error: 'Request body must be valid JSON.', field: 'body' });

    const array = await readJsonObject(new Request('http://localhost/api/pipeline/claim', { method: 'POST', body: '[]' }), route, 1000);
    if (!(array instanceof NextResponse)) throw new Error('expected a response');
    await expect(bodyOf(array)).resolves.toMatchObject({ error: 'Request body must be a JSON object.' });

    const huge = await readJsonObject(new Request('http://localhost/api/pipeline/claim', {
      method: 'POST',
      body: JSON.stringify({ pad: 'x'.repeat(50) }),
    }), route, 10);
    if (!(huge instanceof NextResponse)) throw new Error('expected a response');
    await expect(bodyOf(huge)).resolves.toMatchObject({ error: 'body: at most 10 bytes', field: 'body' });

    expect(unknownField({ personaId: PERSONA_ID }, ['personaId', 'nodeId'], route)).toBeNull();
    const extra = unknownField({ personaId: PERSONA_ID, pad: 1 }, ['personaId', 'nodeId'], route);
    expect(extra).toBeInstanceOf(NextResponse);
    if (!(extra instanceof NextResponse)) return;
    await expect(bodyOf(extra)).resolves.toMatchObject({ error: 'body: unknown field', field: 'pad' });
  });
});

describe('the pipeline target', () => {
  const ROUTE = 'POST /api/pipeline/items';

  it('leaves the slug null when the body omits it', () => {
    expect(parsePipelineTarget({}, ROUTE)).toEqual({ slug: null, name: null, isDefault: null });
  });

  it('takes an explicit slug, name and default flag', () => {
    expect(parsePipelineTarget({ pipeline: 'promo-2026', name: 'Promo', isDefault: true }, ROUTE)).toEqual({
      slug: 'promo-2026',
      name: 'Promo',
      isDefault: true,
    });
  });

  it('refuses a slug the router cannot route', async () => {
    const response = parsePipelineTarget({ pipeline: 'Promo' }, ROUTE);
    expect(response).toBeInstanceOf(NextResponse);
    await expect(bodyOf(response as NextResponse)).resolves.toMatchObject({ field: 'pipeline', code: 'VALIDATION_FAILED' });
  });

  it('refuses a name outside 1-60 characters', async () => {
    for (const name of ['', '   ', 'x'.repeat(61)]) {
      const response = parsePipelineTarget({ name }, ROUTE);
      expect(response).toBeInstanceOf(NextResponse);
      await expect(bodyOf(response as NextResponse)).resolves.toMatchObject({ field: 'name' });
    }
  });

  it('refuses a default flag that is not a boolean', async () => {
    const response = parsePipelineTarget({ isDefault: 'yes' }, ROUTE);
    expect(response).toBeInstanceOf(NextResponse);
    await expect(bodyOf(response as NextResponse)).resolves.toMatchObject({ field: 'isDefault' });
  });

  it('reads the slug from the query, null when absent and undefined when invalid', () => {
    expect(pipelineSlugFromQuery('http://localhost/api/persona/pipeline?personaId=x')).toBeNull();
    expect(pipelineSlugFromQuery('http://localhost/api/persona/pipeline?pipeline=promo')).toBe('promo');
    expect(pipelineSlugFromQuery('http://localhost/api/persona/pipeline?pipeline=Promo')).toBeUndefined();
  });
});
