import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mcpTelemetryHeaders } from '../analytics.js';
import { actionDescription, actionShape, byAction, movedTo, offeredSpecs, registerActionTool, surfaceManifest } from '../action-tool.js';
import { READ_ONLY } from '../tool-annotations.js';
import type { McpToolResponse } from '../tools-call.js';

const SPECS = {
  list: { limit: z.number().int().min(1).max(10).optional().describe('Max rows.') },
  create: { name: z.string().min(1).describe('Display name.'), limit: z.number().int().min(1).max(10).optional().describe('Max rows.') },
  remove: { id: z.string().min(1).describe('Row id.') },
} satisfies Record<string, Record<string, z.ZodType>>;

function text(response: McpToolResponse): string {
  const block = response.content[0];
  return block.type === 'text' ? block.text : '';
}

function handlers(seen: Array<{ action: string; args: unknown; tool: string | null }>) {
  const note = (action: string) => async (args: unknown): Promise<McpToolResponse> => {
    seen.push({ action, args, tool: mcpTelemetryHeaders({ includeVersion: false })['X-MCP-Tool'] ?? null });
    return { content: [{ type: 'text', text: `${action} ok` }] };
  };
  return { list: note('list'), create: note('create'), remove: note('remove') };
}

describe('actionShape', () => {
  const shape = actionShape(SPECS);

  it('is one flat object: an action enum plus every field of every action, optional', () => {
    expect(Object.keys(shape).sort()).toEqual(['action', 'id', 'limit', 'name']);
    expect(shape.action.safeParse('list').success).toBe(true);
    expect(shape.action.safeParse('nope').success).toBe(false);
    expect(shape.action.safeParse(undefined).success).toBe(true);
    for (const field of ['id', 'limit', 'name']) expect(shape[field].safeParse(undefined).success).toBe(true);
  });

  it('keeps a field shared by several actions once, with its first description', () => {
    const json = z.toJSONSchema(z.object(shape));
    expect(JSON.stringify(json)).toContain('Max rows.');
    expect(Object.keys((json as { properties: object }).properties)).toHaveLength(4);
  });

  it('is advertised by tools/list with every field, not an empty object', async () => {
    const server = new McpServer({ name: 't', version: '0.0.0' });
    registerActionTool(server, 'things', 'd', SPECS, READ_ONLY, handlers([]));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'c', version: '0.0.0' });
    await client.connect(b);
    const { tools } = await client.listTools();
    expect(Object.keys((tools[0].inputSchema.properties ?? {}) as object).sort()).toEqual(['action', 'id', 'limit', 'name']);
    expect(tools[0].inputSchema.required ?? []).toEqual([]);
    expect(String((tools[0].inputSchema.properties as Record<string, { description?: string }>).action?.description)).toContain('Defaults to list');
  });
});

describe('actionDescription', () => {
  it('appends the required fields of each action so the agent can tell them apart in a flat schema', () => {
    const description = actionDescription('Manage things.', SPECS);
    expect(description).toContain('Manage things.');
    expect(description).toContain('list (no required fields)');
    expect(description).toContain('create (name)');
    expect(description).toContain('remove (id)');
  });
});

describe('byAction', () => {
  it('refuses conflicting synonym values instead of silently dropping one', async () => {
    const seen: unknown[] = [];
    const specs = { get: { personaId: z.string().min(1).describe('Persona id.') } };
    const run = byAction(
      {
        get: async (args) => {
          seen.push(args);
          return { content: [{ type: 'text', text: 'ok' }] };
        },
      },
      specs,
      'things',
    );

    const conflict = await run({ action: 'get', persona: 'one', personaId: 'two' });
    expect(conflict.isError).toBe(true);
    expect(text(conflict)).toContain('"persona" and "personaId" name the same field');
    expect(seen).toEqual([]);

    const agreed = await run({ action: 'get', persona: 'one', personaId: 'one' });
    expect(agreed.isError).toBeFalsy();
    expect(seen).toEqual([{ personaId: 'one' }]);
  });

  it('formats a thrown handler error with tool and action and scrubs secrets', async () => {
    const specs = { get: { personaId: z.string().min(1).describe('Persona id.') } };
    const run = byAction(
      {
        get: async () => {
          throw new Error('Bearer super-secret-token failed');
        },
      },
      specs,
      'things',
    );

    const response = await run({ action: 'get', personaId: 'one' });
    expect(response.isError).toBe(true);
    expect(text(response)).toContain('Error in things · get:');
    expect(text(response)).toContain('Bearer [redacted]');
    expect(text(response)).not.toContain('super-secret-token');
  });

  it('rejects a handler set that does not match the action specs, so a typo cannot ship', () => {
    expect(() => byAction({ list: async () => ({ content: [] }) } as never, SPECS, 'things')).toThrow(/create, remove/);
    expect(() => byAction({ ...handlers([]), extra: async () => ({ content: [] }) } as never, SPECS, 'things')).toThrow(/extra/);
  });

  it('runs the handler of the chosen action with the parsed fields, inside a tracked call that names tool and action', async () => {
    const seen: Array<{ action: string; args: unknown; tool: string | null }> = [];
    const run = byAction(handlers(seen), SPECS, 'things');
    const response = await run({ action: 'create', name: 'Maria' });
    expect(text(response)).toBe('create ok');
    expect(seen).toEqual([{ action: 'create', args: { name: 'Maria' }, tool: 'things' }]);
  });

  it('names the action in the telemetry headers of the requests it sends', async () => {
    let action: string | undefined;
    const run = byAction(
      { list: async () => { action = mcpTelemetryHeaders({ includeVersion: false })['X-MCP-Action']; return { content: [] }; }, create: async () => ({ content: [] }), remove: async () => ({ content: [] }) },
      SPECS,
      'things',
    );
    await run({ action: 'list' });
    expect(action).toBe('list');
  });

  it('rejects a field that belongs to another action, naming the action and the field', async () => {
    const seen: Array<{ action: string; args: unknown; tool: string | null }> = [];
    const response = await byAction(handlers(seen), SPECS, 'things')({ action: 'list', name: 'Maria' });
    expect(response.isError).toBe(true);
    expect(text(response)).toContain('things · list');
    expect(text(response)).toContain('name');
    expect(seen).toEqual([]);
  });

  it('rejects a missing required field of the chosen action, naming it', async () => {
    const response = await byAction(handlers([]), SPECS, 'things')({ action: 'create' });
    expect(response.isError).toBe(true);
    expect(text(response)).toContain('things · create');
    expect(text(response)).toContain('name');
  });

  it('applies the per-action limits, not just the advertised flat field', async () => {
    const response = await byAction(handlers([]), SPECS, 'things')({ action: 'list', limit: 99 });
    expect(response.isError).toBe(true);
    expect(text(response)).toMatch(/limit:.*<=10/);
  });

  it('rejects an unknown action without calling any handler', async () => {
    const seen: Array<{ action: string; args: unknown; tool: string | null }> = [];
    const response = await byAction(handlers(seen), SPECS, 'things')({ action: 'explode' });
    expect(response.isError).toBe(true);
    expect(text(response)).toContain('explode');
    expect(text(response)).toContain('list, create, remove');
    expect(seen).toEqual([]);
  });

  it('works end to end through a real MCP client: a wrong-branch call is an isError result, not a protocol error', async () => {
    const server = new McpServer({ name: 't', version: '0.0.0' });
    registerActionTool(server, 'things', 'd', SPECS, READ_ONLY, handlers([]));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'c', version: '0.0.0' });
    await client.connect(b);
    const ok = await client.callTool({ name: 'things', arguments: { action: 'remove', id: 'x' } });
    expect(ok.isError).not.toBe(true);
    const wrong = await client.callTool({ name: 'things', arguments: { action: 'remove', name: 'x' } });
    expect(wrong.isError).toBe(true);
  });
});

describe('transport-gated actions', () => {
  it('drops the unavailable action from the offered specs, the shape and the callable actions', async () => {
    const offered = offeredSpecs(SPECS, { unavailable: ['remove'] });
    expect(Object.keys(offered)).toEqual(['list', 'create']);
    expect(Object.keys(actionShape(offered))).not.toContain('id');
    const seen: Array<{ action: string; args: unknown; tool: string | null }> = [];
    const run = byAction(handlers(seen), SPECS, 'things', { unavailable: ['remove'] });
    const response = await run({ action: 'remove', id: 'x' });
    expect(response.isError).toBe(true);
    expect(text(response)).toContain('list, create');
    expect(seen).toEqual([]);
  });

  it('still requires a handler for every offered action and knows no handler without a spec', () => {
    expect(() => byAction({ list: async () => ({ content: [] }), remove: async () => ({ content: [] }) } as never, SPECS, 'things', { unavailable: ['remove'] })).toThrow(/create/);
    expect(() => byAction({ ...handlers([]), ghost: async () => ({ content: [] }) } as never, SPECS, 'things', { unavailable: ['remove'] })).toThrow(/ghost/);
  });
});

describe('action variants', () => {
  it('replaces the field set of an action for this server, in the shape and in the strict re-parse', async () => {
    const variants = { create: { title: z.string().min(1).describe('A title.') } };
    expect(Object.keys(actionShape(offeredSpecs(SPECS, { variants })))).toContain('title');
    expect(Object.keys(actionShape(offeredSpecs(SPECS, { variants })))).not.toContain('name');
    const seen: Array<{ action: string; args: unknown; tool: string | null }> = [];
    const run = byAction(handlers(seen), SPECS, 'things', { variants });
    expect((await run({ action: 'create', name: 'Maria' })).isError).toBe(true);
    expect((await run({ action: 'create', title: 'T' })).isError).not.toBe(true);
    expect(seen).toEqual([{ action: 'create', args: { title: 'T' }, tool: 'things' }]);
  });
});

describe('defaults', () => {
  const WITH_DEFAULT = {
    status: { waitSeconds: z.number().int().min(0).default(0).describe('0 = snapshot.') },
    list: {},
  };

  it('are not applied by the flat shape, so another action never receives them', async () => {
    const shape = actionShape(WITH_DEFAULT);
    expect(shape.waitSeconds.safeParse(undefined)).toMatchObject({ success: true, data: undefined });
    expect(JSON.stringify(z.toJSONSchema(z.object(shape)))).toContain('0 = snapshot.');
    const seen: unknown[] = [];
    const run = byAction({ status: async (args) => { seen.push(args); return { content: [] }; }, list: async (args) => { seen.push(args); return { content: [] }; } }, WITH_DEFAULT, 'jobs');
    expect((await run({ action: 'list' })).isError).not.toBe(true);
    expect((await run({ action: 'status' })).isError).not.toBe(true);
    expect(seen).toEqual([{}, { waitSeconds: 0 }]);
  });

  it('survive a real MCP client round trip: an action without the field is not rejected', async () => {
    const server = new McpServer({ name: 't', version: '0.0.0' });
    registerActionTool(server, 'jobs', 'd', WITH_DEFAULT, READ_ONLY, { status: async () => ({ content: [] }), list: async () => ({ content: [] }) });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'c', version: '0.0.0' });
    await client.connect(b);
    expect((await client.callTool({ name: 'jobs', arguments: { action: 'list' } })).isError).not.toBe(true);
  });
});

describe('registerActionTool', () => {
  const PUBLISH = {
    publish: { persona: z.string().min(1), accounts: z.array(z.string().min(1)).min(1), title: z.string().min(1).max(100).describe('The title of the post.') },
    queue: { personaId: z.string().uuid(), accountIds: z.array(z.string().min(1)).min(1), title: z.string().optional().describe('A title, when the network shows one.') },
    cancel: { scheduleId: z.string().min(1) },
  };
  const SLOT = { get_slot: { postId: z.string().min(1) }, cancel: { scheduleId: z.string().min(1) } };

  async function withClient<TSpecs extends Record<string, Record<string, z.ZodType>>>(
    specs: TSpecs,
    seen: unknown[],
    options: Parameters<typeof registerActionTool>[6] = {},
  ): Promise<Client> {
    const server = new McpServer({ name: 't', version: '0.0.0' });
    const handlers = Object.fromEntries(
      Object.keys(specs).map((action) => [action, async (args: unknown) => { seen.push({ action, args }); return { content: [{ type: 'text', text: `${action} ok` }] }; }]),
    );
    registerActionTool(server, 'under_test', actionDescription('d', specs), specs, READ_ONLY, handlers as never, options);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'c', version: '0.0.0' });
    await client.connect(b);
    return client;
  }

  const answer = async (client: Client, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> => {
    const result = await client.callTool({ name: 'under_test', arguments: args });
    const blocks = result.content as Array<{ text: string }>;
    return { isError: result.isError === true, text: blocks[0]!.text };
  };

  it('refuses a key that no action knows instead of dropping it, and says what the action takes', async () => {
    const seen: unknown[] = [];
    const client = await withClient(SLOT, seen);
    try {
      const result = await answer(client, { action: 'cancel', scheduleId: 's1', limit: 5 });
      expect(result.isError).toBe(true);
      expect(result.text).toBe('Error in under_test · cancel: "limit" is not a field of this tool. Fields of cancel: scheduleId (required).');
      expect(seen).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it('refuses the field of a sibling action even when every required field is present', async () => {
    const seen: unknown[] = [];
    const client = await withClient(SLOT, seen);
    try {
      const result = await answer(client, { action: 'cancel', scheduleId: 's1', postId: 'slot-1' });
      expect(result.isError).toBe(true);
      expect(result.text).toBe('Error in under_test · cancel: "postId" is not a field of cancel; it belongs to get_slot. Fields of cancel: scheduleId (required).');
      expect(seen).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it('accepts personaId and accountIds under the names the sibling action uses', async () => {
    const seen: Array<{ action: string; args: unknown }> = [];
    const client = await withClient(PUBLISH, seen);
    try {
      const id = '11111111-1111-4111-8111-111111111111';
      expect((await answer(client, { action: 'publish', personaId: id, accountIds: ['a-1'], title: 'T' })).isError).toBe(false);
      expect(seen).toEqual([{ action: 'publish', args: { persona: id, accounts: ['a-1'], title: 'T' } }]);
      expect((await answer(client, { action: 'queue', persona: id, accounts: ['a-1'] })).isError).toBe(false);
      expect(seen[1]).toEqual({ action: 'queue', args: { personaId: id, accountIds: ['a-1'] } });
    } finally {
      await client.close();
    }
  });

  it('a missing required field is named together with every field the action takes', async () => {
    const seen: unknown[] = [];
    const client = await withClient(PUBLISH, seen);
    try {
      const result = await answer(client, { action: 'publish', persona: 'p-1' });
      expect(result.text).toBe(
        'Error in under_test · publish: accounts: Invalid input: expected array, received undefined; title: Invalid input: expected string, received undefined. Fields of publish: persona, accounts, title (required).',
      );
    } finally {
      await client.close();
    }
  });

  it('a field that another action constrains differently carries that action next to the first description', async () => {
    const seen: unknown[] = [];
    const client = await withClient(PUBLISH, seen);
    try {
      const { tools } = await client.listTools();
      const properties = tools[0].inputSchema.properties as Record<string, { description?: string }>;
      expect(properties.title.description).toBe('The title of the post. [queue: A title, when the network shows one.]');
    } finally {
      await client.close();
    }
  });

  it('a tool with one action takes it without the action field', async () => {
    const seen: unknown[] = [];
    const client = await withClient({ results: { persona: z.string().optional() } }, seen);
    try {
      const { tools } = await client.listTools();
      expect(tools[0].inputSchema.required).toBeUndefined();
      expect((await answer(client, { persona: 'p-1' })).isError).toBe(false);
      expect(seen).toEqual([{ action: 'results', args: { persona: 'p-1' } }]);
    } finally {
      await client.close();
    }
  });

  it('an action that moved to another tool is refused with the tool that has it now', async () => {
    const seen: unknown[] = [];
    const client = await withClient({ list: {} }, seen, { movedActions: { cancel: 'schedules_write' } });
    try {
      const result = await answer(client, { action: 'cancel' });
      expect(result.isError).toBe(true);
      expect(result.text).toContain('Unknown action "cancel". It moved: call schedules_write with action cancel.');
      const unknown = await answer(client, { action: 'explode' });
      expect(unknown.text).toContain('Unknown action "explode". Actions of under_test: list.');
      expect(seen).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it('records every registered tool with its actions, their fields and what they require', () => {
    const server = new McpServer({ name: 't', version: '0.0.0' });
    const handlers = {
      get_slot: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }),
      cancel: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }),
    };
    registerActionTool(server, 'under_test', actionDescription('d', SLOT), SLOT, READ_ONLY, handlers);
    expect(surfaceManifest(server)).toEqual([
      {
        name: 'under_test',
        readOnly: true,
        actions: [
          { name: 'get_slot', fields: ['postId'], required: ['postId'] },
          { name: 'cancel', fields: ['scheduleId'], required: ['scheduleId'] },
        ],
      },
    ]);
  });

  it('keeps the manifest of one server apart from the next server built', () => {
    const first = new McpServer({ name: 'first', version: '0.0.0' });
    const second = new McpServer({ name: 'second', version: '0.0.0' });
    const handlers = {
      get_slot: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }),
      cancel: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }),
    };
    registerActionTool(first, 'under_test', actionDescription('d', SLOT), SLOT, READ_ONLY, handlers);
    registerActionTool(second, 'under_test', actionDescription('d', SLOT), SLOT, READ_ONLY, handlers);
    registerActionTool(second, 'other_tool', actionDescription('d', SLOT), SLOT, READ_ONLY, handlers);
    expect(surfaceManifest(first)).toHaveLength(1);
    expect(surfaceManifest(second)).toHaveLength(2);
    expect(surfaceManifest(new McpServer({ name: 'empty', version: '0.0.0' }))).toEqual([]);
  });

  it('movedTo names the target tool for every action of a set', () => {
    expect(movedTo('schedules_write', { cancel: {}, retry_slot: {} })).toEqual({ cancel: 'schedules_write', retry_slot: 'schedules_write' });
  });
});

describe('byAction failure text', () => {
  const answering = (response: McpToolResponse) =>
    byAction({ ...handlers([]), create: async () => response }, SPECS, 'things');
  const call = (response: McpToolResponse) => answering(response)({ action: 'create', name: 'a' });

  it('says which tool and action failed when the handler does not', async () => {
    const response = await call({ content: [{ type: 'text', text: 'No persona named "x". Call personas (action: list).' }], isError: true });
    expect(response.isError).toBe(true);
    expect(text(response)).toBe('Error in things · create: No persona named "x". Call personas (action: list).');
  });

  it.each([
    ['a failure that already names them', { content: [{ type: 'text', text: 'Error in things · create: boom' }], isError: true }],
    ['a failure written as JSON', { content: [{ type: 'text', text: '{"ambiguous":true}' }], isError: true }],
    ['a failure with no text', { content: [], isError: true }],
    ['a success', { content: [{ type: 'text', text: 'No persona yet.' }] }],
  ] satisfies Array<[string, McpToolResponse]>)('leaves %s as it is', async (_label, response) => {
    await expect(call(response)).resolves.toEqual(response);
  });

  it('keeps the other blocks of a failure', async () => {
    const image = { type: 'image' as const, data: 'AA==', mimeType: 'image/png' };
    const response = await call({ content: [{ type: 'text', text: 'boom' }, image], isError: true });
    expect(response.content).toEqual([{ type: 'text', text: 'Error in things · create: boom' }, image]);
  });
});
