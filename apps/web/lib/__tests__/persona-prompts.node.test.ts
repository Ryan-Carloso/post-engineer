import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import type { Database } from '@/lib/supabase/database.gen';
import { PersonaPromptStoreError, listPromptIdsForPersona, listPromptPersonas, setPromptPersonas } from '@/lib/persona-prompts';

const ALICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ANA = '11111111-1111-4111-8111-111111111111';
const BETO = '22222222-2222-4222-8222-222222222222';
const PROMPT = '99999999-9999-4999-8999-999999999999';

interface Result {
  data: unknown;
  error: { code?: string; message: string } | null;
}

interface Recorded {
  table: string;
  calls: string[];
}

function builder(result: Result, record: Recorded): Record<string, unknown> {
  const query: Record<string, unknown> = {
    select: (columns: string) => {
      record.calls.push(`select ${columns}`);
      return query;
    },
    eq: (column: string, value: unknown) => {
      record.calls.push(`eq ${column}=${String(value)}`);
      return query;
    },
    order: (column: string, options: { ascending: boolean }) => {
      record.calls.push(`order ${column} ${options.ascending ? 'asc' : 'desc'}`);
      return query;
    },
    maybeSingle: () => {
      record.calls.push('maybeSingle');
      return Promise.resolve(result);
    },
    then: (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve),
  };
  return query;
}

function fakeDb(
  responses: Record<string, Result>,
  rpcResult: Result = { data: [], error: null },
): { client: SupabaseClient<Database>; records: Recorded[]; rpcCalls: Array<{ name: string; args: unknown }> } {
  const records: Recorded[] = [];
  const rpcCalls: Array<{ name: string; args: unknown }> = [];
  const client = {
    from: (table: string) => {
      const record: Recorded = { table, calls: [] };
      records.push(record);
      return builder(responses[table] ?? { data: null, error: null }, record);
    },
    rpc: (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return Promise.resolve(rpcResult);
    },
  } as unknown as SupabaseClient<Database>;
  return { client, records, rpcCalls };
}

describe('listPromptPersonas', () => {
  it('marks only the personas with a link row and keeps the newest persona first', async () => {
    const db = fakeDb({
      personas: { data: [{ id: ANA, name: 'Ana' }, { id: BETO, name: 'Beto' }], error: null },
      persona_prompts: { data: [{ persona_id: BETO }], error: null },
    });
    const personas = await listPromptPersonas(db.client, PROMPT, ALICE);
    expect(personas).toEqual([
      { id: ANA, name: 'Ana', linked: false },
      { id: BETO, name: 'Beto', linked: true },
    ]);
    expect(db.records.map((entry) => entry.table)).toEqual(['personas', 'persona_prompts']);
    expect(db.records[0]?.calls).toEqual([
      'select id, name',
      `eq user_id=${ALICE}`,
      'order created_at desc',
      'order id asc',
    ]);
    expect(db.records[1]?.calls).toEqual(['select persona_id', `eq prompt_id=${PROMPT}`]);
  });

  it('fails loudly when the persona read fails', async () => {
    const db = fakeDb({ personas: { data: null, error: { message: 'down' } } });
    await expect(listPromptPersonas(db.client, PROMPT, ALICE)).rejects.toBeInstanceOf(PersonaPromptStoreError);
  });

  it('fails loudly when the link read fails', async () => {
    const db = fakeDb({
      personas: { data: [], error: null },
      persona_prompts: { data: null, error: { message: 'down' } },
    });
    await expect(listPromptPersonas(db.client, PROMPT, ALICE)).rejects.toBeInstanceOf(PersonaPromptStoreError);
  });
});

describe('listPromptIdsForPersona', () => {
  it('reads the prompt ids linked to the persona', async () => {
    const db = fakeDb({
      persona_prompts: { data: [{ prompt_id: PROMPT }, { prompt_id: '88888888-8888-4888-8888-888888888888' }], error: null },
    });
    const ids = await listPromptIdsForPersona(db.client, ANA);
    expect(ids).toEqual([PROMPT, '88888888-8888-4888-8888-888888888888']);
    expect(db.records.map((entry) => entry.table)).toEqual(['persona_prompts']);
    expect(db.records[0]?.calls).toEqual(['select prompt_id', `eq persona_id=${ANA}`]);
  });

  it('fails loudly when the link read fails', async () => {
    const db = fakeDb({ persona_prompts: { data: null, error: { message: 'down' } } });
    await expect(listPromptIdsForPersona(db.client, ANA)).rejects.toBeInstanceOf(PersonaPromptStoreError);
  });
});

describe('setPromptPersonas', () => {
  it('answers not_found without calling the function when the prompt is not the caller own', async () => {
    const db = fakeDb({ user_prompts: { data: null, error: null } });
    const outcome = await setPromptPersonas(db.client, ALICE, 'my-prompt', [ANA]);
    expect(outcome).toEqual({ kind: 'not_found' });
    expect(db.rpcCalls).toEqual([]);
  });

  it('replaces the set through the function with the owner, the prompt and the ids', async () => {
    const db = fakeDb(
      { user_prompts: { data: { id: PROMPT, owner_id: ALICE }, error: null } },
      { data: [{ id: ANA, name: 'Ana', linked: true }], error: null },
    );
    const outcome = await setPromptPersonas(db.client, ALICE, 'my-prompt', [ANA]);
    expect(outcome).toEqual({ kind: 'saved', personas: [{ id: ANA, name: 'Ana', linked: true }] });
    expect(db.rpcCalls).toEqual([
      { name: 'set_prompt_personas', args: { p_user_id: ALICE, p_prompt_id: PROMPT, p_persona_ids: [ANA] } },
    ]);
  });

  it('maps PT404 to not_found and PT400 to unknown_persona', async () => {
    const missing = fakeDb(
      { user_prompts: { data: { id: PROMPT, owner_id: ALICE }, error: null } },
      { data: null, error: { code: 'PT404', message: 'prompt not found' } },
    );
    expect(await setPromptPersonas(missing.client, ALICE, 'my-prompt', [])).toEqual({ kind: 'not_found' });

    const foreign = fakeDb(
      { user_prompts: { data: { id: PROMPT, owner_id: ALICE }, error: null } },
      { data: null, error: { code: 'PT400', message: 'persona not found' } },
    );
    expect(await setPromptPersonas(foreign.client, ALICE, 'my-prompt', [BETO])).toEqual({ kind: 'unknown_persona' });
  });

  it('fails loudly on any other function error', async () => {
    const db = fakeDb(
      { user_prompts: { data: { id: PROMPT, owner_id: ALICE }, error: null } },
      { data: null, error: { code: '42P01', message: 'down' } },
    );
    await expect(setPromptPersonas(db.client, ALICE, 'my-prompt', [ANA])).rejects.toBeInstanceOf(PersonaPromptStoreError);
  });

  it('rejects a function payload that is not the persona list', async () => {
    const db = fakeDb(
      { user_prompts: { data: { id: PROMPT, owner_id: ALICE }, error: null } },
      { data: [{ id: ANA }], error: null },
    );
    await expect(setPromptPersonas(db.client, ALICE, 'my-prompt', [ANA])).rejects.toBeInstanceOf(PersonaPromptStoreError);
  });

  it('reads the prompt through the owner and slug columns, not the id alone', async () => {
    const db = fakeDb({
      user_prompts: { data: { id: PROMPT, owner_id: ALICE }, error: null },
    });
    await setPromptPersonas(db.client, ALICE, 'my-prompt', []);
    expect(db.records[0]?.calls).toContain(`eq owner_id=${ALICE}`);
    expect(db.records[0]?.calls).toContain('eq slug=my-prompt');
    expect(db.records[0]?.calls).toContain('maybeSingle');
  });
});
