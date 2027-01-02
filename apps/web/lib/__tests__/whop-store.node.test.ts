import { describe, expect, it } from 'vitest';
import { WhopStore } from '@/lib/whop/whop-store';

type Result = { data: unknown; error: { code?: string; message: string } | null };

function fakeSupabase(results: Result[]) {
  const calls: Array<{ table: string; ops: string[]; filters: unknown[][] }> = [];
  let index = 0;
  const from = (table: string) => {
    const record = { table, ops: [] as string[], filters: [] as unknown[][] };
    calls.push(record);
    const result = results[index];
    index += 1;
    const builder: Record<string, unknown> = {};
    for (const op of ['select', 'eq', 'is', 'in', 'gte', 'lt', 'order', 'limit', 'insert', 'update', 'delete', 'upsert']) {
      builder[op] = (...args: unknown[]) => {
        record.ops.push(op);
        if (op === 'eq' || op === 'is' || op === 'gte' || op === 'lt') record.filters.push(args);
        return builder;
      };
    }
    builder.maybeSingle = async () => result;
    builder.single = async () => result;
    builder.then = (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve);
    return builder;
  };
  return { client: { from } as never, calls };
}

const ok = (data: unknown): Result => ({ data, error: null });

describe('whop store', () => {
  it('reads persona owner, post owner and connections', async () => {
    const { client } = fakeSupabase([
      ok({ user_id: 'owner-1' }),
      ok({ user_id: 'owner-1', schedule_id: 'sched-1' }),
      ok({ persona_id: 'persona-1' }),
      ok({ business_id: 'biz_1' }),
      ok({ business_id: 'biz_1' }),
      ok([{ business_id: 'biz_1' }]),
      ok([{ business_id: 'biz_1' }]),
    ]);
    const store = new WhopStore(client);
    await expect(store.personaOwner('persona-1')).resolves.toBe('owner-1');
    await expect(store.postOwnerAndPersona('post-1')).resolves.toEqual({ ownerId: 'owner-1', personaId: 'persona-1' });
    await expect(store.connectionForPersona('persona-1')).resolves.toMatchObject({ business_id: 'biz_1' });
    await expect(store.connectionForBusiness('biz_1')).resolves.toMatchObject({ business_id: 'biz_1' });
    await expect(store.connectionsForOwner('owner-1')).resolves.toHaveLength(1);
    await expect(store.allConnections()).resolves.toHaveLength(1);
  });

  it('writes connection lifecycle rows', async () => {
    const { client, calls } = fakeSupabase([
      ok({ business_id: 'biz_1' }),
      ok([{ id: 'conn-1' }]),
      ok(null),
      ok(null),
      ok(null),
      ok(null),
      ok({ state_hash: 'hash-1' }),
    ]);
    const store = new WhopStore(client);
    await expect(
      store.upsertConnection({ owner_id: 'owner-1', persona_id: 'persona-1', business_id: 'biz_1' } as never),
    ).resolves.toMatchObject({ business_id: 'biz_1' });
    await expect(store.rotateTokensCas('persona-1', 'old', 'new')).resolves.toBe(true);
    await store.markNeedsReconnect('persona-1');
    await store.deleteConnection('persona-1');
    await store.pickVariant('persona-1', 'plan_1', 'prod_1');
    await store.saveOAuthState({ state_hash: 'hash-1' } as never);
    await expect(store.consumeOAuthState('hash-1', 'owner-1')).resolves.toMatchObject({ state_hash: 'hash-1' });
    expect(calls.map((call) => call.table)).toContain('whop_oauth_states');
    expect(calls.at(-1)).toMatchObject({
      table: 'whop_oauth_states',
      ops: ['delete', 'eq', 'eq', 'select'],
      filters: [['state_hash', 'hash-1'], ['owner_id', 'owner-1']],
    });
  });

  it('writes intents and checkout links', async () => {
    const { client } = fakeSupabase([
      ok({ id: 'intent-1' }),
      ok({ id: 'intent-1' }),
      ok(null),
      ok({ id: 'link-1' }),
      ok({ id: 'link-1' }),
      ok({ id: 'link-1' }),
    ]);
    const store = new WhopStore(client);
    await expect(store.intentFor('persona-1', 'alerts')).resolves.toMatchObject({ id: 'intent-1' });
    await expect(store.insertIntent({ persona_id: 'persona-1', slug: 'alerts' } as never)).resolves.toMatchObject({ id: 'intent-1' });
    await store.updateIntent('intent-1', { status: 'completed' });
    await expect(store.linkForPostVariant('post-1', 'plan_1')).resolves.toMatchObject({ id: 'link-1' });
    await expect(store.linkForCheckout('ch_1')).resolves.toMatchObject({ id: 'link-1' });
    await expect(store.insertLink({ post_id: 'post-1' } as never)).resolves.toMatchObject({ id: 'link-1' });
  });

  it('ledger insert dedupes on unique violation and rethrows other errors', async () => {
    const { client } = fakeSupabase([
      ok(null),
      { data: null, error: { code: '23505', message: 'duplicate' } },
      { data: null, error: { code: '42501', message: 'denied' } },
    ]);
    const store = new WhopStore(client);
    const row = { business_id: 'biz_1', event_type: 'payment.succeeded', kind: 'new_sale', amount: '9.00', currency: 'usd' } as never;
    await expect(store.insertLedger(row)).resolves.toBe(true);
    await expect(store.insertLedger(row)).resolves.toBe(false);
    await expect(store.insertLedger(row)).rejects.toThrow('denied');
  });

  it('reads ledger origins, applies pending adjustments and sales rows', async () => {
    const { client } = fakeSupabase([
      ok({ id: 'ledger-1' }),
      ok({ id: 'ledger-1' }),
      ok(null),
      ok([{ id: 'ledger-1', amount: '9.00' }]),
      ok(null),
      { data: null, error: { code: '23505', message: 'duplicate' } },
      ok({ success: true }),
      { data: null, error: { code: '23505', message: 'duplicate' } },
      ok({ success: false }),
      ok(null),
    ]);
    const store = new WhopStore(client);
    await expect(store.ledgerForMembership('mem_1')).resolves.toMatchObject({ id: 'ledger-1' });
    await expect(store.ledgerForPayment('pay_1')).resolves.toMatchObject({ id: 'ledger-1' });
    await store.applyPendingAdjustments('pay_1', 'owner-1', 'persona-1', 'post-1');
    await expect(
      store.salesRows({ personaIds: ['persona-1'], postId: 'post-1', sinceIso: '2026-12-01T00:00:00.000Z', limit: 10 }),
    ).resolves.toHaveLength(1);
    await expect(store.recordWebhookEvent('wh_1', 'payment.succeeded', 'biz_1')).resolves.toBe(true);
    await expect(store.recordWebhookEvent('wh_1', 'payment.succeeded', 'biz_1')).resolves.toBe(false);
    await expect(store.recordWebhookEvent('wh_2', 'payment.succeeded', 'biz_1')).resolves.toBe(true);
    await store.markWebhookProcessed('wh_2');
  });

  it('bounds sales rows above by untilIso when given', async () => {
    const { client, calls } = fakeSupabase([ok([{ id: 'ledger-1' }])]);
    const store = new WhopStore(client);
    await expect(
      store.salesRows({
        personaIds: ['persona-1'],
        sinceIso: '2026-01-05T00:00:00.000Z',
        untilIso: '2026-01-12T00:00:00.000Z',
        limit: 10,
      }),
    ).resolves.toHaveLength(1);
    expect(calls[0]?.ops).toContain('lt');
    expect(calls[0]?.filters).toContainEqual(['created_at', '2026-01-12T00:00:00.000Z']);
  });

  it('throws supabase errors instead of masking them', async () => {
    const { client } = fakeSupabase([{ data: null, error: { message: 'boom' } }]);
    const store = new WhopStore(client);
    await expect(store.personaOwner('persona-1')).rejects.toThrow('boom');
  });
});

describe('whop store dispute rows', () => {
  it('reads the rows of one dispute, also when the event names no business', async () => {
    const rows = [{ kind: 'dispute', status: 'lost', amount: '-9.00' }];
    const { client, calls } = fakeSupabase([ok(rows), ok(null), ok(rows)]);
    const store = new WhopStore(client);
    await expect(store.ledgerForDispute('dp_1', 'biz_1')).resolves.toEqual(rows);
    await expect(store.ledgerForDispute('dp_1', 'biz_1')).resolves.toEqual([]);
    await expect(store.ledgerForDispute('dp_1', null)).resolves.toEqual(rows);
    expect(calls.map((call) => call.filters[1])).toEqual([
      ['business_id', 'biz_1'],
      ['business_id', 'biz_1'],
      ['business_id', null],
    ]);
  });

  it('throws a read failure instead of recording a wrong amount', async () => {
    const { client } = fakeSupabase([{ data: null, error: { message: 'boom' } }]);
    await expect(new WhopStore(client).ledgerForDispute('dp_1', 'biz_1')).rejects.toThrow('boom');
  });
});

describe('whop store persona ownership scope', () => {
  it('returns only personas owned by the owner', async () => {
    const { client } = fakeSupabase([ok([{ id: 'persona-1' }])]);
    const store = new WhopStore(client);
    await expect(store.personaIdsOwnedBy('owner-1', ['persona-1', 'persona-2'])).resolves.toEqual(['persona-1']);
    await expect(store.personaIdsOwnedBy('owner-1', [])).resolves.toEqual([]);
  });
});

describe('whop store empty sales scope', () => {
  it('returns no rows without querying when personaIds is empty', async () => {
    const { client, calls } = fakeSupabase([]);
    const store = new WhopStore(client);
    await expect(
      store.salesRows({ personaIds: [], sinceIso: '2026-12-01T00:00:00.000Z', limit: 10 }),
    ).resolves.toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
