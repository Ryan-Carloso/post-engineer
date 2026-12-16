import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(), debug: vi.fn() },
}));
const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureAs: vi.fn(),
  captureException: vi.fn(),
  captureExceptionAs: vi.fn(),
}));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => posthogMock) }));

import { GET, PUT } from '../route';
import { POST as enqueue } from '@/app/api/pipeline/items/route';
import { POST as claim } from '@/app/api/pipeline/claim/route';
import { POST as submit } from '@/app/api/pipeline/submit/route';
import { POST as reject } from '@/app/api/pipeline/reject/route';
import { POST as decide } from '@/app/api/pipeline/decide/route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { PIPELINE_GRAPH_MAX_BYTES, defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const ITEM_ID = '33333333-3333-4333-8333-333333333333';
const CLAIM_TOKEN = '66666666-6666-4666-8666-666666666666';

const PIPELINE_ID = '44444444-4444-4444-8444-444444444444';

const ITEM_ROW = {
  id: ITEM_ID,
  user_id: USER_ID,
  persona_id: PERSONA_ID,
  pipeline_id: PIPELINE_ID,
  parent_item_id: null,
  pipeline_version: 1,
  node_id: 'ideas',
  status: 'claimed',
  claim_expires_at: '2026-06-01T12:15:00.000Z',
  claim_token: CLAIM_TOKEN,
  loop_count: 0,
  reject_comments: [],
  output: null,
  created_at: '2026-06-01T12:00:00.000Z',
  updated_at: '2026-06-01T12:00:00.000Z',
};

interface RpcResult {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

function matchingRow(data: unknown, filters: Array<[string, unknown]>): unknown {
  if (typeof data !== 'object' || data === null) return data ?? null;
  const row = data as Record<string, unknown>;
  const rejected = filters.some(([column, value]) => column in row && row[column] !== value);
  return rejected ? null : row;
}

function setup(options: {
  auth?: { isApiKey?: boolean; personaIds?: string[] | null };
  persona?: { data: unknown; error: unknown };
  pipeline?: { data: unknown; error: unknown };
  pipelineFallback?: { data: unknown; error: unknown };
  item?: { data: unknown; error: unknown };
  rpc?: (name: string, args: Record<string, unknown>) => RpcResult;
} = {}) {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => options.rpc?.(name, args) ?? { data: [], error: null });
  let pipelineReads = 0;
  const from = vi.fn((table: string) => {
    let result = options.item;
    if (table === 'personas') result = options.persona;
    if (table === 'persona_pipelines') result = options.pipeline;
    const resolved = result ?? { data: table === 'personas' ? { id: PERSONA_ID } : null, error: null };
    const filters: Array<[string, unknown]> = [];
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        if (table !== 'persona_pipelines') return resolved;
        pipelineReads += 1;
        const candidate = pipelineReads > 1 && options.pipelineFallback !== undefined ? options.pipelineFallback : resolved;
        return { ...candidate, data: matchingRow(candidate.data, filters) };
      },
    };
    return builder;
  });
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from, rpc } as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...options.auth },
    error: null,
  } as never);
  return { from, rpc };
}

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

describe('persona pipeline routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(applyRateLimit).mockResolvedValue(null);
  });

  it('returns the default graph when the persona has not saved one', async () => {
    setup({ pipeline: { data: null, error: null }, rpc: () => ({ data: [], error: null }) });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.version).toBeNull();
    expect(body.template).toMatchObject({
      slug: 'default',
      roles: [
        { nodeId: 'ideas', role: 'Ideator', suggestedPromptKind: 'script' },
        { nodeId: 'generate', role: 'Generator', suggestedPromptKind: 'video' },
        { nodeId: 'edit', role: 'Editor', suggestedPromptKind: 'video' },
        { nodeId: 'schedule', role: 'Publisher', suggestedPromptKind: 'general' },
      ],
    });
    expect(body.nodes).toEqual(defaultPersonaPipelineGraph().nodes);
    expect(body.counts).toEqual({});
    expect(applyRateLimit).toHaveBeenCalledWith(
      expect.any(Request),
      CALLER_RATE_LIMITS.personaPipeline.browser,
      USER_ID,
    );
  });

  it('reads the default row when the persona saved a pipeline without marking one default', async () => {
    const graph = defaultPersonaPipelineGraph();
    setup({
      pipeline: { data: null, error: null },
      pipelineFallback: {
        data: { version: 3, nodes: graph.nodes, edges: graph.edges, slug: 'default', name: 'Pipeline', is_default: false },
        error: null,
      },
      rpc: () => ({ data: [], error: null }),
    });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, version: 3, pipeline: 'default' });
  });

  it('refuses a persona outside a scoped API key before reading the graph', async () => {
    const { from } = setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'PERSONA_SCOPE_DENIED' });
    expect(from).not.toHaveBeenCalled();
  });

  it('logs a persona lookup failure and answers 500', async () => {
    setup({ persona: { data: null, error: { code: 'XX000', message: 'db down' } } });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      '[GET /api/persona/pipeline] 500 Failed to load the persona.',
      { code: 'XX000', message: 'db down' },
      expect.objectContaining({ route: 'GET /api/persona/pipeline' }),
    );
  });

  it('answers 500 when the pipeline row cannot be read', async () => {
    setup({ pipeline: { data: null, error: { code: 'XX000', message: 'db down' } } });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: 'Failed to load the pipeline.' });
  });

  it('answers 500 when the stored graph no longer parses', async () => {
    setup({
      pipeline: { data: { version: 2, nodes: 'nope', edges: [], slug: 'default', name: 'Pipeline', is_default: true }, error: null },
    });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: 'The stored pipeline graph is invalid.' });
  });

  it('loads a legacy single-schedule stored graph', async () => {
    const graph = defaultPersonaPipelineGraph();
    const schedule = graph.nodes.find((node) => node.type === 'schedule');
    if (schedule === undefined) throw new Error('missing schedule');
    setup({
      pipeline: {
        data: { version: 2, nodes: [schedule], edges: [], slug: 'default', name: 'Pipeline', is_default: true },
        error: null,
      },
    });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, version: 2, template: null, nodes: [schedule], edges: [] });
  });

  it('refuses to save a single-schedule pipeline', async () => {
    const graph = defaultPersonaPipelineGraph();
    const schedule = graph.nodes.find((node) => node.type === 'schedule');
    if (schedule === undefined) throw new Error('missing schedule');
    setup();
    const response = await PUT(
      jsonRequest('http://localhost/api/persona/pipeline', { personaId: PERSONA_ID, nodes: [schedule], edges: [] }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: 'graph: min_nodes' });
  });

  it('answers 500 when the counts fail after the graph was read', async () => {
    setup({ rpc: () => ({ data: null, error: { code: 'XX000', message: 'db down' } }) });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: 'Failed to load the pipeline.' });
  });

  it('answers 404 for a slug the persona never saved', async () => {
    setup({ pipeline: { data: null, error: null } });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}&pipeline=promo`));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: 'PIPELINE_NOT_FOUND' });
  });

  it('answers 500 when a save returns no row', async () => {
    const graph = defaultPersonaPipelineGraph();
    setup({ rpc: () => ({ data: [], error: null }) });
    const response = await PUT(jsonRequest('http://localhost/api/persona/pipeline', { personaId: PERSONA_ID, ...graph }));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: 'Failed to save the pipeline.' });
  });

  it('answers 404 for an item that is gone and 500 when the item read fails', async () => {
    setup({ item: { data: null, error: null } });
    const missing = await submit(jsonRequest('http://localhost/api/pipeline/submit', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, items: [{ text: 'the cut' }] }));
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({ code: 'PIPELINE_ITEM_NOT_FOUND' });

    setup({ item: { data: null, error: { code: 'XX000', message: 'db down' } } });
    const failed = await reject(jsonRequest('http://localhost/api/pipeline/reject', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, comment: 'cut it' }));
    expect(failed.status).toBe(500);
    await expect(failed.json()).resolves.toMatchObject({ error: 'Failed to load the pipeline item.' });
  });

  it('answers 500 when the pipeline request returns nothing', async () => {
    setup({ rpc: () => ({ data: [], error: null }) });
    const response = await enqueue(jsonRequest('http://localhost/api/pipeline/items', { personaId: PERSONA_ID, item: { text: 'an idea' } }));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: 'The pipeline request returned nothing.' });
  });

  it('answers 500 when the fallback read for the default slug fails', async () => {
    setup({
      pipeline: { data: null, error: null },
      pipelineFallback: { data: null, error: { code: 'XX000', message: 'db down' } },
    });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: 'Failed to load the pipeline.' });
  });

  it('maps the rpc error codes to their statuses', async () => {
    const { rpc } = setup({ rpc: () => ({ data: null, error: { code: 'PT400', message: 'bad move' } }) });
    const bad = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas' }));
    expect(bad.status).toBe(400);

    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PT404', message: 'gone' } });
    const gone = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas' }));
    expect(gone.status).toBe(404);
    await expect(gone.json()).resolves.toMatchObject({ code: 'PIPELINE_NOT_FOUND', field: 'pipeline' });

    rpc.mockResolvedValueOnce({ data: null, error: { code: 'ZZ000', message: 'boom' } });
    const failed = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas' }));
    expect(failed.status).toBe(500);
    await expect(failed.json()).resolves.toMatchObject({ error: 'The pipeline request failed.' });
  });

  it('reports a typo in the slug as an unknown pipeline, not an unknown item', async () => {
    const { rpc } = setup({ rpc: () => ({ data: null, error: { code: 'PT404', message: 'pipeline not found' } }) });
    const response = await enqueue(
      jsonRequest('http://localhost/api/pipeline/items', { personaId: PERSONA_ID, pipeline: 'prmo', item: { text: 'an idea' } }),
    );
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: 'PIPELINE_NOT_FOUND', field: 'pipeline' });
    expect(rpc).toHaveBeenCalledWith('enqueue_pipeline_item', expect.objectContaining({ p_slug: 'prmo' }));
  });

  it('answers 500 when the rpc returns an item row it cannot read', async () => {
    setup({ rpc: () => ({ data: [{ id: ITEM_ID }], error: null }) });
    const response = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas' }));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: 'The pipeline request returned an unreadable item.' });
  });

  it('keeps only the count rows it can read', async () => {
    setup({
      rpc: () => ({
        data: [
          { node_id: 'ideas', total: 2, status: 'ready' },
          { junk: true },
          { node_id: 'edit', total: 1, status: 'weird' },
        ],
        error: null,
      }),
    });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ counts: { ideas: { ready: 2, claimed: 0 } } });
  });


  it('answers 404 when the persona belongs to somebody else', async () => {
    setup({ persona: { data: null, error: null } });
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: 'PERSONA_NOT_FOUND' });
  });

  it('answers 404 when the save reports an unknown persona', async () => {
    const graph = defaultPersonaPipelineGraph();
    setup({ rpc: () => ({ data: null, error: { code: 'PT404', message: 'persona not found' } }) });
    const response = await PUT(jsonRequest('http://localhost/api/persona/pipeline', { personaId: PERSONA_ID, ...graph }));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: 'PERSONA_NOT_FOUND' });
  });

  it('answers with the parent item when a submit fans out', async () => {
    const child = { ...ITEM_ROW, id: '55555555-5555-4555-8555-555555555555', parent_item_id: ITEM_ID, node_id: 'edit' };
    const parent = { ...ITEM_ROW, status: 'done', output: { items: [{ text: 'one' }, { text: 'two' }] } };
    setup({
      item: { data: { persona_id: PERSONA_ID }, error: null },
      rpc: () => ({ data: [child, parent], error: null }),
    });
    const response = await submit(
      jsonRequest('http://localhost/api/pipeline/submit', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, items: [{ text: 'one' }, { text: 'two' }] }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      item: { id: ITEM_ID, status: 'done', parentItemId: null, output: { items: [{ text: 'one' }, { text: 'two' }] } },
    });
  });

  it('rejects a save whose name carries a control character', async () => {
    const graph = defaultPersonaPipelineGraph();
    const { rpc } = setup();
    const response = await PUT(
      jsonRequest('http://localhost/api/persona/pipeline', { personaId: PERSONA_ID, name: 'Morning\u0001 run', ...graph }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'name' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects a forward cycle before saving', async () => {
    const { rpc } = setup();
    const graph = defaultPersonaPipelineGraph();
    graph.edges = [
      { id: 'out', source: 'ideas', target: 'edit', kind: 'forward' },
      { id: 'back', source: 'edit', target: 'ideas', kind: 'forward' },
    ];
    const response = await PUT(jsonRequest('http://localhost/api/persona/pipeline', { personaId: PERSONA_ID, ...graph }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: 'graph: forward_cycle' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('saves a reject cycle that omitted the loop cap with the default of 3', async () => {
    const graph = defaultPersonaPipelineGraph();
    const approval = graph.nodes.find((node) => node.id === 'approve-cut');
    if (approval === undefined) throw new Error('missing approval');
    approval.config.rejectTargetId = 'edit';
    graph.edges.push({ id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' });
    delete approval.config.maxLoops;
    const { rpc } = setup({
      rpc: () => ({ data: [{ version: 4 }], error: null }),
    });
    const response = await PUT(jsonRequest('http://localhost/api/persona/pipeline', { personaId: PERSONA_ID, nodes: graph.nodes, edges: graph.edges }));
    expect(response.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.pipelineWrite, USER_ID);
    const args = rpc.mock.calls[0]?.[1] as { p_nodes: Array<{ id: string; config: { maxLoops?: number } }> };
    expect(args.p_nodes.find((node) => node.id === 'approve-cut')?.config.maxLoops).toBe(3);
    await expect(response.json()).resolves.toMatchObject({ success: true, version: 4, template: { slug: 'default' } });
  });

  it('claims the next item and returns nothing when the node is empty', async () => {
    const { rpc } = setup({ rpc: () => ({ data: [ITEM_ROW], error: null }) });
    const claimed = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas' }));
    expect(claimed.status).toBe(200);
    await expect(claimed.json()).resolves.toMatchObject({ item: { id: ITEM_ID, nodeId: 'ideas', status: 'claimed' } });
    expect(rpc).toHaveBeenCalledWith('claim_next_pipeline_item', expect.objectContaining({ p_node_id: 'ideas', p_persona_id: PERSONA_ID, p_slug: null }));

    rpc.mockResolvedValueOnce({ data: [], error: null });
    const empty = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas' }));
    await expect(empty.json()).resolves.toEqual({ success: true, item: null });
  });

  it('answers 409 when the claim update matches no row', async () => {
    setup({ rpc: () => ({ data: null, error: { code: 'PT409', message: 'pipeline item claim conflict' } }) });
    const response = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas' }));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: 'PIPELINE_ITEM_CONFLICT' });
    expect(logger.warn).toHaveBeenCalledWith(
      '[POST /api/pipeline/claim] 409 The pipeline item is no longer claimed.',
      expect.objectContaining({ code: 'PIPELINE_ITEM_CONFLICT' }),
    );
  });

  it('does not submit an item whose persona is outside the key', async () => {
    const { rpc } = setup({
      auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] },
      item: { data: { persona_id: PERSONA_ID }, error: null },
    });
    const response = await submit(jsonRequest('http://localhost/api/pipeline/submit', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, items: [{ text: 'the cut' }] }));
    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects with the comment and enqueues only after the persona check', async () => {
    const { rpc } = setup({
      item: { data: { persona_id: PERSONA_ID }, error: null },
      rpc: (name) => ({ data: name === 'reject_pipeline_item' ? [{ ...ITEM_ROW, status: 'ready', node_id: 'edit', loop_count: 1 }] : [ITEM_ROW], error: null }),
    });
    const rejected = await reject(jsonRequest('http://localhost/api/pipeline/reject', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, comment: 'cut the intro' }));
    expect(rejected.status).toBe(200);
    expect(requireSupabaseSession).toHaveBeenCalledWith();
    expect(rpc).toHaveBeenCalledWith('reject_pipeline_item', expect.objectContaining({ p_comment: 'cut the intro', p_item_id: ITEM_ID }));

    const queued = await enqueue(jsonRequest('http://localhost/api/pipeline/items', { personaId: PERSONA_ID, item: { text: 'a morning idea' } }));
    expect(queued.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('enqueue_pipeline_item', expect.objectContaining({ p_output: { text: 'a morning idea' }, p_slug: null }));
  });

  it('queues a payload sent as the deprecated text field', async () => {
    const { rpc } = setup({ rpc: () => ({ data: [ITEM_ROW], error: null }) });
    const response = await enqueue(jsonRequest('http://localhost/api/pipeline/items', { personaId: PERSONA_ID, text: 'a morning idea' }));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'enqueue_pipeline_item',
      expect.objectContaining({ p_output: { text: 'a morning idea' }, p_slug: null }),
    );
  });

  it('refuses an enqueue that sends item and text together', async () => {
    const { rpc } = setup({ rpc: () => ({ data: [ITEM_ROW], error: null }) });
    const response = await enqueue(
      jsonRequest('http://localhost/api/pipeline/items', { personaId: PERSONA_ID, item: { text: 'a' }, text: 'b' }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'text' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('submits a payload sent as the deprecated text field', async () => {
    const { rpc } = setup({
      item: { data: { persona_id: PERSONA_ID }, error: null },
      rpc: () => ({ data: [{ ...ITEM_ROW, status: 'ready', node_id: 'edit' }], error: null }),
    });
    const response = await submit(jsonRequest('http://localhost/api/pipeline/submit', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, text: 'the cut' }));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('submit_pipeline_item', expect.objectContaining({ p_items: [{ text: 'the cut' }] }));
  });

  it('refuses a submit that sends items and text together', async () => {
    const { rpc } = setup({ item: { data: { persona_id: PERSONA_ID }, error: null } });
    const response = await submit(
      jsonRequest('http://localhost/api/pipeline/submit', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, items: [{ text: 'a' }], text: 'b' }),
    );
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns the caller, rate limit and body errors before touching the database', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: null } as never);
    const routes = [
      () => GET(new Request('http://localhost/api/persona/pipeline')),
      () => PUT(jsonRequest('http://localhost/api/persona/pipeline', {})),
      () => claim(jsonRequest('http://localhost/api/pipeline/claim', {})),
      () => submit(jsonRequest('http://localhost/api/pipeline/submit', {})),
      () => reject(jsonRequest('http://localhost/api/pipeline/reject', {})),
      () => enqueue(jsonRequest('http://localhost/api/pipeline/items', {})),
    ];
    for (const call of routes) {
      const response = await call();
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ error: 'Authentication required.' });
    }

    setup();
    vi.mocked(applyRateLimit).mockImplementation(async () => NextResponse.json({ success: false, error: 'slow down' }, { status: 429 }));
    for (const call of routes) {
      const response = await call();
      expect(response.status).toBe(429);
      await expect(response.json()).resolves.toMatchObject({ error: 'slow down' });
    }

    setup({ auth: { isApiKey: true, personaIds: [PERSONA_ID] } });
    await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}`));
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), CALLER_RATE_LIMITS.personaPipeline.machine, USER_ID);

    vi.mocked(applyRateLimit).mockResolvedValue(null);
    setup();
    const missing = await GET(new Request('http://localhost/api/persona/pipeline'));
    expect(missing.status).toBe(400);
    await expect(missing.json()).resolves.toMatchObject({ field: 'personaId', code: 'VALIDATION_FAILED' });

    const broken = await PUT(new Request('http://localhost/api/persona/pipeline', { method: 'PUT', body: 'nope' }));
    expect(broken.status).toBe(400);
    await expect(broken.json()).resolves.toMatchObject({ error: 'Request body must be valid JSON.', field: 'body' });

    const unknown = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'ideas', pad: 1 }));
    await expect(unknown.json()).resolves.toMatchObject({ error: 'body: unknown field', field: 'pad' });

    const persona = await enqueue(jsonRequest('http://localhost/api/pipeline/items', { personaId: 'not-a-uuid', item: { text: 'hi' } }));
    await expect(persona.json()).resolves.toMatchObject({ error: 'personaId must be a UUID.', field: 'personaId' });

    const node = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'has space' }));
    await expect(node.json()).resolves.toMatchObject({ error: 'nodeId must be a short id.', field: 'nodeId' });

    const item = await submit(jsonRequest('http://localhost/api/pipeline/submit', { itemId: 'nope', items: [{ text: 'hi' }] }));
    await expect(item.json()).resolves.toMatchObject({ error: 'itemId must be a UUID.', field: 'itemId' });

    const items = await submit(jsonRequest('http://localhost/api/pipeline/submit', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, items: [] }));
    await expect(items.json()).resolves.toMatchObject({
      error: 'items must carry 1-10 payloads of text, links or media.',
      field: 'items',
    });

    const comment = await reject(jsonRequest('http://localhost/api/pipeline/reject', { itemId: ITEM_ID, claimToken: CLAIM_TOKEN, comment: '' }));
    await expect(comment.json()).resolves.toMatchObject({ error: 'comment is required and must be plain text.', field: 'comment' });

    const { rpc } = setup({ rpc: () => ({ data: [ITEM_ROW], error: null }) });
    const bare = await enqueue(jsonRequest('http://localhost/api/pipeline/items', { personaId: PERSONA_ID }));
    expect(bare.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('enqueue_pipeline_item', expect.objectContaining({ p_output: null }));

    const graph = defaultPersonaPipelineGraph();
    const base = { personaId: PERSONA_ID, nodes: graph.nodes, edges: graph.edges, pad: '' };
    const pad = 'x'.repeat(PIPELINE_GRAPH_MAX_BYTES - Buffer.byteLength(JSON.stringify(base)));
    const oversized = await PUT(jsonRequest('http://localhost/api/persona/pipeline', { ...base, pad }));
    await expect(oversized.json()).resolves.toMatchObject({ error: 'body: unknown field', field: 'pad' });
  });
});

describe('decide', () => {
  it('authenticates from the owner session only, never from a bearer key', async () => {
    setup({
      item: { data: { persona_id: PERSONA_ID }, error: null },
      rpc: () => ({ data: [{ ...ITEM_ROW, status: 'ready', node_id: 'schedule' }], error: null }),
    });
    vi.mocked(requireSupabaseSession).mockImplementation(async (request?: Request) =>
      request === undefined
        ? ({ auth: { userId: USER_ID, accessToken: 'token' }, error: null } as never)
        : ({ auth: null, error: new Response(JSON.stringify({ error: 'Auth required' }), { status: 401 }) } as never),
    );
    const response = await decide(
      new Request('http://localhost/api/pipeline/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer pe_live_not-a-session' },
        body: JSON.stringify({ itemId: ITEM_ID, nodeId: 'approve', decision: 'approve' }),
      }),
    );
    expect(response.status).toBe(200);
    expect(requireSupabaseSession).toHaveBeenCalledWith();
  });

  it('refuses a decision the contract does not define', async () => {
    const { rpc } = setup();
    const response = await decide(jsonRequest('http://localhost/api/pipeline/decide', { itemId: ITEM_ID, nodeId: 'approve', decision: 'maybe' }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'decision', code: 'VALIDATION_FAILED' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a rejection without a comment before reaching the database', async () => {
    const { rpc } = setup();
    const response = await decide(
      jsonRequest('http://localhost/api/pipeline/decide', { itemId: ITEM_ID, nodeId: 'approve', decision: 'reject' }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'comment', code: 'VALIDATION_FAILED' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses an empty comment before reaching the database', async () => {
    const { rpc } = setup();
    const response = await decide(
      jsonRequest('http://localhost/api/pipeline/decide', { itemId: ITEM_ID, nodeId: 'approve', decision: 'reject', comment: '   ' }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'comment' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a body that is not valid JSON', async () => {
    setup();
    const response = await decide(
      new Request('http://localhost/api/pipeline/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{oops',
      }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: 'body must be valid JSON.',
      field: 'body',
      code: 'VALIDATION_FAILED',
    });
  });

  it('refuses a body that is not a JSON object', async () => {
    setup();
    for (const body of ['null', '"text"', '42', '[]']) {
      const response = await decide(
        new Request('http://localhost/api/pipeline/decide', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        }),
      );
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: 'body must be a JSON object.',
        field: 'body',
        code: 'VALIDATION_FAILED',
      });
    }
  });

  it('refuses a body over the size limit before parsing it', async () => {
    setup();
    const response = await decide(
      new Request('http://localhost/api/pipeline/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(PIPELINE_GRAPH_MAX_BYTES + 1),
      }),
    );
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: 'body is too large.',
      field: 'body',
      code: 'VALIDATION_FAILED',
    });
  });

  it('approves with the decision and no comment', async () => {
    const { rpc } = setup({
      item: { data: { persona_id: PERSONA_ID }, error: null },
      rpc: () => ({ data: [{ ...ITEM_ROW, status: 'ready', node_id: 'schedule' }], error: null }),
    });
    const response = await decide(jsonRequest('http://localhost/api/pipeline/decide', { itemId: ITEM_ID, nodeId: 'approve', decision: 'approve' }));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'decide_pipeline_item',
      expect.objectContaining({ p_decision: 'approve', p_comment: null, p_item_id: ITEM_ID, p_expected_node_id: 'approve' }),
    );
  });
});

describe('the pipeline routes guard their input', () => {
  it('refuses a slug in the query the contract does not allow', async () => {
    setup();
    const response = await GET(new Request(`http://localhost/api/persona/pipeline?personaId=${PERSONA_ID}&pipeline=Promo`));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'pipeline' });
  });

  it('refuses an item payload with nothing in it', async () => {
    const { rpc } = setup({ pipeline: { data: null, error: null } });
    const response = await enqueue(jsonRequest('http://localhost/api/pipeline/items', { personaId: PERSONA_ID, item: {} }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'item' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a decide without an item id', async () => {
    const { rpc } = setup();
    const response = await decide(jsonRequest('http://localhost/api/pipeline/decide', { decision: 'approve' }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'itemId' });
    expect(rpc).not.toHaveBeenCalled();
  });
});

const GATE_GRAPH = {
  nodes: [
    { id: 'ideas', type: 'ideas' },
    { id: 'approve', type: 'human_approval' },
    { id: 'schedule', type: 'schedule' },
  ],
};

describe('the gate belongs to the owner', () => {
  it('refuses a machine claim on a human approval node', async () => {
    const { rpc } = setup({
      auth: { isApiKey: true, personaIds: [PERSONA_ID] },
      pipeline: { data: GATE_GRAPH, error: null },
      rpc: () => ({ data: [], error: null }),
    });
    const response = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'approve' }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'PIPELINE_GATE_OWNER_ONLY', field: 'nodeId' });
    expect(rpc).toHaveBeenCalledWith('claim_next_pipeline_item', expect.objectContaining({ p_node_id: 'approve', p_machine: true }));
  });

  it('lets the owner claim at the gate', async () => {
    const { rpc } = setup({
      pipeline: { data: GATE_GRAPH, error: null },
      rpc: () => ({ data: [ITEM_ROW], error: null }),
    });
    const response = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'approve' }));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('claim_next_pipeline_item', expect.objectContaining({ p_node_id: 'approve' }));
  });

  it('maps a gate PT403 from the claim RPC to PIPELINE_GATE_OWNER_ONLY for a machine claim', async () => {
    const { rpc } = setup({
      auth: { isApiKey: true, personaIds: [PERSONA_ID] },
      pipeline: { data: { nodes: [{ id: 'approve', type: 'human_approval' }] }, error: null },
      rpc: () => ({ data: null, error: { code: 'PT403', message: 'gate owner only' } }),
    });
    const response = await claim(jsonRequest('http://localhost/api/pipeline/claim', { personaId: PERSONA_ID, nodeId: 'approve' }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'PIPELINE_GATE_OWNER_ONLY' });
    expect(rpc).toHaveBeenCalledWith('claim_next_pipeline_item', expect.objectContaining({ p_node_id: 'approve', p_machine: true }));
  });


  it('decides as the owner with the comment', async () => {
    const { rpc } = setup({
      item: { data: { persona_id: PERSONA_ID }, error: null },
      rpc: () => ({ data: [{ ...ITEM_ROW, status: 'ready', node_id: 'ideas', loop_count: 1 }], error: null }),
    });
    const response = await decide(
      jsonRequest('http://localhost/api/pipeline/decide', { itemId: ITEM_ID, nodeId: 'approve', decision: 'reject', comment: 'cut the intro' }),
    );
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'decide_pipeline_item',
      expect.objectContaining({ p_decision: 'reject', p_comment: 'cut the intro', p_item_id: ITEM_ID, p_expected_node_id: 'approve' }),
    );
  });
});
