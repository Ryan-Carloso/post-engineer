import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const serviceClient = vi.hoisted(() => ({ current: null as unknown as SupabaseClient }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => serviceClient.current,
}));

import { listGateItemsForOwner, listItemsForOwner } from '@/lib/pipeline-items-list';

type Row = Record<string, unknown>;

interface FakeOptions {
  error?: { message: string } | null;
  calls?: Array<{ table: string; filters: Row; order: [string, unknown] | null; limit: number | null }>;
}

class FakeQuery {
  private filters: Row = {};
  private orderBy: [string, unknown] | null = null;
  private limitCount: number | null = null;

  constructor(
    private rows: Row[],
    private table: string,
    private options: FakeOptions,
  ) {}

  select(): this {
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters[column] = value;
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filters[column] = { in: values };
    return this;
  }

  order(column: string, options?: unknown): this {
    this.orderBy = [column, options];
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  then(resolve: (value: { data: Row[] | null; error: unknown }) => void): void {
    this.options.calls?.push({
      table: this.table,
      filters: this.filters,
      order: this.orderBy,
      limit: this.limitCount,
    });
    if (this.options.error) {
      resolve({ data: null, error: this.options.error });
      return;
    }
    const matched = this.rows.filter((row) =>
      Object.entries(this.filters).every(([column, value]) =>
        typeof value === 'object' && value !== null && 'in' in value
          ? (value as { in: unknown[] }).in.includes(row[column])
          : row[column] === value,
      ),
    );
    resolve({ data: this.limitCount === null ? matched : matched.slice(0, this.limitCount), error: null });
  }
}

function makeSupabase(tables: Record<string, Row[]>, options: FakeOptions = {}): SupabaseClient {
  return {
    from: (table: string) => new FakeQuery(tables[table] ?? [], table, options),
  } as unknown as SupabaseClient;
}

const PERSONA = '11111111-1111-4111-8111-111111111111';
const PIPELINE = '22222222-2222-4222-8222-222222222222';

function itemRow(overrides: Row = {}): Row {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    persona_id: PERSONA,
    pipeline_id: PIPELINE,
    pipeline_slug: 'default',
    parent_item_id: null,
    pipeline_version: 2,
    node_id: 'node-review',
    status: 'ready',
    claim_expires_at: null,
    claim_token: null,
    loop_count: 0,
    reject_comments: [],
    output: { text: 'hello' },
    created_at: '2025-01-01T00:00:00.000Z',
    user_id: 'user-1',
    ...overrides,
  };
}

const ROUTE = 'GET /api/pipeline/items';

describe('listItemsForOwner', () => {
  it('returns the owner items filtered by persona and limit', async () => {
    const calls: FakeOptions['calls'] = [];
    serviceClient.current = makeSupabase(
      {
        persona_pipeline_items: [
          itemRow(),
          itemRow({ id: '44444444-4444-4444-8444-444444444444', node_id: 'node-schedule', status: 'done' }),
          itemRow({ user_id: 'user-2' }),
        ],
      },
      { calls },
    );

    const response = await listItemsForOwner('user-1', { personaId: PERSONA, status: null, nodeId: null, limit: 1 }, ROUTE);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: '33333333-3333-4333-8333-333333333333',
      personaId: PERSONA,
      pipelineId: PIPELINE,
      pipelineVersion: 2,
      nodeId: 'node-review',
      status: 'ready',
      createdAt: '2025-01-01T00:00:00.000Z',
    });
    expect(calls?.[0]).toEqual({
      table: 'persona_pipeline_items',
      filters: { user_id: 'user-1', persona_id: PERSONA },
      order: ['created_at', { ascending: true }],
      limit: 1,
    });
  });

  it('passes the status and node filters to the query', async () => {
    const calls: FakeOptions['calls'] = [];
    serviceClient.current = makeSupabase({ persona_pipeline_items: [itemRow()] }, { calls });

    const response = await listItemsForOwner(
      'user-1',
      { personaId: PERSONA, status: 'ready', nodeId: 'node-review', limit: 25 },
      ROUTE,
    );

    expect(response.status).toBe(200);
    expect(calls?.[0]?.filters).toEqual({
      user_id: 'user-1',
      persona_id: PERSONA,
      status: 'ready',
      node_id: 'node-review',
    });
    expect(calls?.[0]?.limit).toBe(25);
  });

  it('drops rows the view cannot read', async () => {
    serviceClient.current = makeSupabase({
      persona_pipeline_items: [itemRow(), itemRow({ status: 'archived' }), { id: 'broken' }],
    });

    const response = await listItemsForOwner('user-1', { personaId: PERSONA, status: null, nodeId: null, limit: 50 }, ROUTE);
    const body = await response.json();

    expect(body.items).toHaveLength(1);
    expect(body.items[0].nodeId).toBe('node-review');
  });

  it('answers 500 when the query fails', async () => {
    serviceClient.current = makeSupabase({}, { error: { message: 'boom' } });

    const response = await listItemsForOwner('user-1', { personaId: PERSONA, status: null, nodeId: null, limit: 50 }, ROUTE);
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.error).toBe('Failed to load the pipeline items.');
  });
});

const NOW = Date.parse('2026-01-02T00:00:00.000Z');

function makeGateSupabase(rows: Row[], error: { message: string } | null = null) {
  const rpc = vi.fn(async () => ({ data: error === null ? rows : null, error }));
  serviceClient.current = { rpc } as unknown as SupabaseClient;
  return rpc;
}

describe('listGateItemsForOwner', () => {
  it('answers the gate items the exact-version rpc returns, with label and overdue', async () => {
    const rpc = makeGateSupabase([
      itemRow({
        node_id: 'node-gate',
        node_label: 'Revisão do dono',
        created_at: '2025-12-31T20:00:00.000Z',
        output: { text: 'ready text', links: ['https://x.invalid/a'] },
      }),
    ]);

    const response = await listGateItemsForOwner('user-1', 50, ROUTE, NOW);
    const body = await response.json();

    expect(rpc).toHaveBeenCalledWith('list_gate_items', { p_user_id: 'user-1', p_limit: 50 });
    expect(response.status).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: '33333333-3333-4333-8333-333333333333',
      personaId: PERSONA,
      pipelineSlug: 'default',
      nodeId: 'node-gate',
      nodeLabel: 'Revisão do dono',
      overdue: true,
      output: { text: 'ready text', links: ['https://x.invalid/a'] },
    });
  });

  it('marks an item younger than a day as not overdue', async () => {
    makeGateSupabase([itemRow({ node_id: 'node-gate', node_label: null, pipeline_slug: undefined, created_at: '2026-01-01T12:00:00.000Z' })]);

    const response = await listGateItemsForOwner('user-1', 50, ROUTE, NOW);
    const body = await response.json();

    expect(body.items[0].overdue).toBe(false);
    expect(body.items[0].nodeLabel).toBeNull();
    expect(body.items[0].pipelineSlug).toBeNull();
  });

  it('pairs gate metadata with its own row when an unreadable row comes first', async () => {
    makeGateSupabase([
      { junk: true },
      itemRow({
        node_id: 'node-gate',
        node_label: 'Revisão do dono',
        pipeline_slug: 'promo',
        created_at: '2026-01-01T12:00:00.000Z',
      }),
    ]);

    const response = await listGateItemsForOwner('user-1', 50, ROUTE, NOW);
    const body = await response.json();

    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: '33333333-3333-4333-8333-333333333333',
      pipelineSlug: 'promo',
      nodeLabel: 'Revisão do dono',
      overdue: false,
    });
  });

  it('answers nothing when no item waits at a gate', async () => {
    makeGateSupabase([]);

    const response = await listGateItemsForOwner('user-1', 50, ROUTE, NOW);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.items).toEqual([]);
  });

  it('answers 500 when the gate rpc fails', async () => {
    makeGateSupabase([], { message: 'items down' });

    const response = await listGateItemsForOwner('user-1', 50, ROUTE, NOW);
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toBe('Failed to load the pipeline items.');
  });
});
