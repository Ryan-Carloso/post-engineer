import { describe, expect, it } from 'vitest';
import { createLiveStore, type LiveDestinationRow, type LiveSessionRow } from '@/lib/live-store';

type Result = { data: unknown; error: { message: string } | null };

interface RecordedCall {
  table: string;
  ops: Array<{ op: string; args: unknown[] }>;
}

class FakeQuery {
  constructor(
    private readonly call: RecordedCall,
    private readonly result: Result,
  ) {}

  private record(op: string, args: unknown[]): this {
    this.call.ops.push({ op, args });
    return this;
  }

  select(...args: unknown[]): this {
    return this.record('select', args);
  }

  insert(...args: unknown[]): this {
    return this.record('insert', args);
  }

  update(...args: unknown[]): this {
    return this.record('update', args);
  }

  eq(...args: unknown[]): this {
    return this.record('eq', args);
  }

  in(...args: unknown[]): this {
    return this.record('in', args);
  }

  is(...args: unknown[]): this {
    return this.record('is', args);
  }

  gt(...args: unknown[]): this {
    return this.record('gt', args);
  }

  order(...args: unknown[]): this {
    return this.record('order', args);
  }

  single(): Promise<Result> {
    this.record('single', []);
    return Promise.resolve(this.result);
  }

  maybeSingle(): Promise<Result> {
    this.record('maybeSingle', []);
    return Promise.resolve(this.result);
  }

  then<T>(onFulfilled: (value: Result) => T): Promise<T> {
    return Promise.resolve(this.result).then(onFulfilled);
  }
}

function makeStore(results: Result[]) {
  const calls: RecordedCall[] = [];
  const queue = [...results];
  const supabase = {
    from(table: string) {
      const call: RecordedCall = { table, ops: [] };
      calls.push(call);
      const result = queue.shift();
      if (result === undefined) throw new Error(`no queued result for ${table}`);
      return new FakeQuery(call, result);
    },
  };
  return { store: createLiveStore(supabase as never), calls };
}

function ok(data: unknown): Result {
  return { data, error: null };
}

function failed(message: string): Result {
  return { data: null, error: { message } };
}

const sessionRow: LiveSessionRow = {
  id: 'session-1',
  user_id: 'user-1',
  persona_id: null,
  title: 'Live',
  description: '',
  status: 'created',
  pairing_code_hash: null,
  pairing_expires_at: null,
  pairing_used_at: null,
  created_at: '2026-12-16T12:00:00.000Z',
  updated_at: '2026-12-16T12:00:00.000Z',
  started_at: null,
  ended_at: null,
};

const destinationRow: LiveDestinationRow = {
  id: 'dest-1',
  session_id: 'session-1',
  user_id: 'user-1',
  provider: 'youtube',
  provider_account_id: 'channel-1',
  external_id: null,
  external_stream_id: null,
  status: 'pending',
  encrypted_connection: null,
  permalink: null,
  error: null,
  created_at: '2026-12-16T12:00:00.000Z',
  updated_at: '2026-12-16T12:00:00.000Z',
  ended_at: null,
};

function eqArgs(call: RecordedCall | undefined): unknown[][] {
  return (call?.ops ?? []).filter((entry) => entry.op === 'eq').map((entry) => entry.args);
}

describe('createLiveStore sessions', () => {
  it('finds the active session scoped to the user and active statuses', async () => {
    const { store, calls } = makeStore([ok(sessionRow)]);
    await expect(store.findActiveSession('user-1')).resolves.toEqual(sessionRow);
    expect(calls[0]?.table).toBe('live_sessions');
    expect(eqArgs(calls[0])).toEqual([['user_id', 'user-1']]);
    expect(calls[0]?.ops).toContainEqual({ op: 'in', args: ['status', ['created', 'live']] });
  });

  it('returns null when no session is active and throws on a query error', async () => {
    const empty = makeStore([ok(null)]);
    await expect(empty.store.findActiveSession('user-1')).resolves.toBeNull();
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.findActiveSession('user-1')).rejects.toThrow(
      'Failed to load the active live session: db down',
    );
  });

  it('inserts a session and returns the stored row', async () => {
    const row = {
      user_id: 'user-1',
      persona_id: null,
      title: 'Live',
      description: '',
      status: 'created' as const,
    };
    const { store, calls } = makeStore([ok(sessionRow)]);
    await expect(store.insertSession(row)).resolves.toEqual(sessionRow);
    expect(calls[0]?.ops).toContainEqual({ op: 'insert', args: [row] });
    const broken = makeStore([failed('unique violation')]);
    await expect(broken.store.insertSession(row)).rejects.toThrow(
      'Failed to create the live session: unique violation',
    );
  });

  it('inserts destinations and rejects empty or failed inserts', async () => {
    const rows = [
      {
        session_id: 'session-1',
        user_id: 'user-1',
        provider: 'youtube' as const,
        provider_account_id: 'channel-1',
        status: 'pending' as const,
      },
    ];
    const { store, calls } = makeStore([ok([destinationRow])]);
    await expect(store.insertDestinations(rows)).resolves.toEqual([destinationRow]);
    expect(calls[0]?.table).toBe('live_destinations');
    expect(calls[0]?.ops).toContainEqual({ op: 'insert', args: [rows] });
    const empty = makeStore([ok(null)]);
    await expect(empty.store.insertDestinations(rows)).rejects.toThrow(
      'Failed to create the live destinations: no rows returned',
    );
    const broken = makeStore([failed('fk violation')]);
    await expect(broken.store.insertDestinations(rows)).rejects.toThrow(
      'Failed to create the live destinations: fk violation',
    );
  });

  it('updates a session scoped to its owner with a fresh updated_at', async () => {
    const { store, calls } = makeStore([ok(null)]);
    await store.updateSession('session-1', 'user-1', { status: 'live' });
    const update = calls[0]?.ops.find((entry) => entry.op === 'update');
    expect(update?.args[0]).toMatchObject({ status: 'live' });
    expect((update?.args[0] as { updated_at: string }).updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(eqArgs(calls[0])).toEqual([
      ['id', 'session-1'],
      ['user_id', 'user-1'],
    ]);
    const broken = makeStore([failed('write failed')]);
    await expect(broken.store.updateSession('session-1', 'user-1', { status: 'ended' })).rejects.toThrow(
      'Failed to update the live session: write failed',
    );
  });

  it('updates a destination scoped to its owner with a fresh updated_at', async () => {
    const { store, calls } = makeStore([ok(null)]);
    await store.updateDestination('dest-1', 'user-1', { status: 'ready', error: null });
    const update = calls[0]?.ops.find((entry) => entry.op === 'update');
    expect(update?.args[0]).toMatchObject({ status: 'ready', error: null });
    expect((update?.args[0] as { updated_at: string }).updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(eqArgs(calls[0])).toEqual([
      ['id', 'dest-1'],
      ['user_id', 'user-1'],
    ]);
    const broken = makeStore([failed('write failed')]);
    await expect(broken.store.updateDestination('dest-1', 'user-1', { status: 'ended' })).rejects.toThrow(
      'Failed to update the live destination: write failed',
    );
  });
});

describe('createLiveStore loading', () => {
  it('loads a session with its destinations in creation order', async () => {
    const { store, calls } = makeStore([ok(sessionRow), ok([destinationRow])]);
    await expect(store.getSession('user-1', 'session-1')).resolves.toEqual({
      session: sessionRow,
      destinations: [destinationRow],
    });
    expect(eqArgs(calls[0])).toEqual([
      ['id', 'session-1'],
      ['user_id', 'user-1'],
    ]);
    expect(calls[1]?.table).toBe('live_destinations');
    expect(eqArgs(calls[1])).toEqual([['session_id', 'session-1']]);
    expect(calls[1]?.ops).toContainEqual({ op: 'order', args: ['created_at', { ascending: true }] });
  });

  it('returns null for a missing session and throws on session or destination errors', async () => {
    const missing = makeStore([ok(null)]);
    await expect(missing.store.getSession('user-1', 'nope')).resolves.toBeNull();
    const brokenSession = makeStore([failed('db down')]);
    await expect(brokenSession.store.getSession('user-1', 'session-1')).rejects.toThrow(
      'Failed to load the live session: db down',
    );
    const brokenDestinations = makeStore([ok(sessionRow), failed('db down')]);
    await expect(brokenDestinations.store.getSession('user-1', 'session-1')).rejects.toThrow(
      'Failed to load live destinations: db down',
    );
    const emptyDestinations = makeStore([ok(sessionRow), ok(null)]);
    await expect(emptyDestinations.store.getSession('user-1', 'session-1')).rejects.toThrow(
      'Failed to load live destinations: no rows returned',
    );
  });

  it('loads a session by pairing hash and returns null for an unknown hash', async () => {
    const { store, calls } = makeStore([ok(sessionRow), ok([destinationRow])]);
    await expect(store.getSessionByPairingHash('hash-1')).resolves.toEqual({
      session: sessionRow,
      destinations: [destinationRow],
    });
    expect(eqArgs(calls[0])).toEqual([['pairing_code_hash', 'hash-1']]);
    const missing = makeStore([ok(null)]);
    await expect(missing.store.getSessionByPairingHash('nope')).resolves.toBeNull();
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.getSessionByPairingHash('hash-1')).rejects.toThrow(
      'Failed to load the live session: db down',
    );
  });

  it('claims a pairing code only while unused and unexpired', async () => {
    const nowIso = '2026-12-16T12:00:00.000Z';
    const { store, calls } = makeStore([ok([{ id: 'session-1' }])]);
    await expect(store.claimPairing('session-1', 'hash-1', nowIso)).resolves.toBe(true);
    expect(calls[0]?.ops).toContainEqual({
      op: 'update',
      args: [{ pairing_used_at: nowIso, updated_at: nowIso }],
    });
    expect(eqArgs(calls[0])).toEqual([
      ['id', 'session-1'],
      ['pairing_code_hash', 'hash-1'],
    ]);
    expect(calls[0]?.ops).toContainEqual({ op: 'is', args: ['pairing_used_at', null] });
    expect(calls[0]?.ops).toContainEqual({ op: 'gt', args: ['pairing_expires_at', nowIso] });
    const replay = makeStore([ok([])]);
    await expect(replay.store.claimPairing('session-1', 'hash-1', nowIso)).resolves.toBe(false);
    const empty = makeStore([ok(null)]);
    await expect(empty.store.claimPairing('session-1', 'hash-1', nowIso)).rejects.toThrow(
      'Failed to claim the pairing code: no rows returned',
    );
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.claimPairing('session-1', 'hash-1', nowIso)).rejects.toThrow(
      'Failed to claim the pairing code: db down',
    );
  });
});

describe('createLiveStore accounts and personas', () => {
  it('checks a connected account by user, provider and account id', async () => {
    const { store, calls } = makeStore([ok({ id: 'account-1' })]);
    await expect(store.accountExists('user-1', 'youtube', 'channel-1')).resolves.toBe(true);
    expect(calls[0]?.table).toBe('social_accounts');
    expect(eqArgs(calls[0])).toEqual([
      ['user_id', 'user-1'],
      ['provider', 'youtube'],
      ['provider_account_id', 'channel-1'],
    ]);
    const missing = makeStore([ok(null)]);
    await expect(missing.store.accountExists('user-1', 'youtube', 'nope')).resolves.toBe(false);
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.accountExists('user-1', 'youtube', 'channel-1')).rejects.toThrow(
      'Failed to load the connected account: db down',
    );
  });

  it('checks a persona belongs to the user', async () => {
    const { store, calls } = makeStore([ok({ id: 'persona-1' })]);
    await expect(store.personaExists('user-1', 'persona-1')).resolves.toBe(true);
    expect(calls[0]?.table).toBe('personas');
    expect(eqArgs(calls[0])).toEqual([
      ['id', 'persona-1'],
      ['user_id', 'user-1'],
    ]);
    const missing = makeStore([ok(null)]);
    await expect(missing.store.personaExists('user-1', 'nope')).resolves.toBe(false);
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.personaExists('user-1', 'persona-1')).rejects.toThrow(
      'Failed to load the persona: db down',
    );
  });

  it('checks an account is bound to the persona', async () => {
    const { store, calls } = makeStore([ok({ persona_id: 'persona-1' })]);
    await expect(store.accountBoundToPersona('persona-1', 'facebook', 'page-1')).resolves.toBe(true);
    expect(calls[0]?.table).toBe('persona_default_accounts');
    expect(eqArgs(calls[0])).toEqual([
      ['persona_id', 'persona-1'],
      ['provider', 'facebook'],
      ['provider_account_id', 'page-1'],
    ]);
    const missing = makeStore([ok(null)]);
    await expect(missing.store.accountBoundToPersona('persona-1', 'facebook', 'nope')).resolves.toBe(false);
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.accountBoundToPersona('persona-1', 'facebook', 'page-1')).rejects.toThrow(
      'Failed to load the persona account binding: db down',
    );
  });
});

describe('createLiveStore rumble connection', () => {
  it('reads the stored connection, distinguishing a missing account from an unsaved key', async () => {
    const saved = makeStore([ok({ encrypted_rumble_live_connection: 'enc-value' })]);
    await expect(saved.store.getRumbleConnection('user-1', 'rumble-1')).resolves.toBe('enc-value');
    expect(eqArgs(saved.calls[0])).toEqual([
      ['user_id', 'user-1'],
      ['provider', 'rumble'],
      ['provider_account_id', 'rumble-1'],
    ]);
    const unsaved = makeStore([ok({ encrypted_rumble_live_connection: null })]);
    await expect(unsaved.store.getRumbleConnection('user-1', 'rumble-1')).resolves.toBeNull();
    const missing = makeStore([ok(null)]);
    await expect(missing.store.getRumbleConnection('user-1', 'nope')).resolves.toBeUndefined();
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.getRumbleConnection('user-1', 'rumble-1')).rejects.toThrow(
      'Failed to load the Rumble live connection: db down',
    );
  });

  it('saves the connection only on the owned rumble account row', async () => {
    const { store, calls } = makeStore([ok([{ id: 'account-1' }])]);
    await expect(store.setRumbleConnection('user-1', 'rumble-1', 'enc-value')).resolves.toBe(true);
    const update = calls[0]?.ops.find((entry) => entry.op === 'update');
    expect(update?.args[0]).toMatchObject({ encrypted_rumble_live_connection: 'enc-value' });
    expect(eqArgs(calls[0])).toEqual([
      ['user_id', 'user-1'],
      ['provider', 'rumble'],
      ['provider_account_id', 'rumble-1'],
    ]);
    const missing = makeStore([ok([])]);
    await expect(missing.store.setRumbleConnection('user-1', 'nope', 'enc-value')).resolves.toBe(false);
    const empty = makeStore([ok(null)]);
    await expect(empty.store.setRumbleConnection('user-1', 'rumble-1', 'enc-value')).rejects.toThrow(
      'Failed to save the Rumble live connection: no rows returned',
    );
    const broken = makeStore([failed('db down')]);
    await expect(broken.store.setRumbleConnection('user-1', 'rumble-1', 'enc-value')).rejects.toThrow(
      'Failed to save the Rumble live connection: db down',
    );
  });
});
