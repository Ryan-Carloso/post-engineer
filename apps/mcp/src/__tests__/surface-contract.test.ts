import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { surfaceManifest } from '../action-tool.js';
import { writesByName } from '../tool-annotations.js';
import type { PostEngineerClient } from '../client.js';

const UNKNOWN_KEY = '__no_action_takes_this_key__';

interface PropertySchema {
  type?: string | string[];
  enum?: unknown[];
  anyOf?: PropertySchema[];
  items?: PropertySchema;
  minimum?: number;
  minLength?: number;
  pattern?: string;
  format?: string;
}

function acceptsText(property: PropertySchema | undefined): boolean {
  return (
    property !== undefined &&
    property.type === 'string' &&
    property.enum === undefined &&
    property.pattern === undefined &&
    property.format === undefined &&
    (property.minLength ?? 1) <= 1
  );
}

interface Answer {
  isError: boolean;
  text: string;
}

async function withSurface(run: (call: (name: string, args: Record<string, unknown>) => Promise<Answer>, tools: Awaited<ReturnType<Client['listTools']>>['tools'], server: ReturnType<typeof createPostEngineerMcpServer>) => Promise<void>): Promise<void> {
  const server = createPostEngineerMcpServer({} as unknown as PostEngineerClient, 'stdio');
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'surface-contract', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  const call = async (name: string, args: Record<string, unknown>): Promise<Answer> => {
    const result = await mcp.callTool({ name, arguments: args });
    const block = (result.content as Array<{ type: string; text?: string }>)[0];
    return { isError: result.isError === true, text: block !== undefined && block.type === 'text' ? (block.text ?? '') : '' };
  };
  try {
    await run(call, (await mcp.listTools()).tools, server);
  } finally {
    await mcp.close();
  }
}

const fieldsOf = (tool: { actions: ReadonlyArray<{ fields: readonly string[] }> }): string[] => [...new Set(tool.actions.flatMap((action) => action.fields))];

describe('the registered surface', () => {
  it('matches tools/list: same tools, same actions, and read-only exactly where the annotations say so', async () => {
    await withSurface(async (_call, tools, server) => {
      const listed = new Map(tools.map((tool) => [tool.name, tool]));
      const manifest = surfaceManifest(server);
      expect([...listed.keys()].sort()).toEqual(manifest.map((tool) => tool.name).sort());
      for (const tool of manifest) {
        const advertised = listed.get(tool.name);
        const action = advertised?.inputSchema.properties?.action as { enum?: string[] } | undefined;
        expect(action?.enum ?? [], `${tool.name} actions`).toEqual(tool.actions.map((entry) => entry.name));
        expect(advertised?.annotations?.readOnlyHint, `${tool.name} readOnlyHint`).toBe(tool.readOnly);
        expect(advertised?.annotations?.destructiveHint, `${tool.name} destructiveHint`).toBe(!tool.readOnly);
        expect(writesByName(tool.name), `${tool.name} is named after what it does`).toBe(!tool.readOnly);
      }
    });
  });

  it('every action refuses a key it does not take, and names who takes it', async () => {
    await withSurface(async (call, tools, server) => {
      const advertised = new Map(
        tools.map((tool) => [tool.name, (tool.inputSchema.properties ?? {}) as Record<string, PropertySchema | undefined>]),
      );
      let checked = 0;
      for (const tool of surfaceManifest(server)) {
        const properties = advertised.get(tool.name) ?? {};
        const every = fieldsOf(tool);
        for (const action of tool.actions) {
          const unknown = await call(tool.name, { action: action.name, [UNKNOWN_KEY]: 'x' });
          expect(unknown.isError, `${tool.name} · ${action.name} accepted an unknown key`).toBe(true);
          expect(unknown.text, `${tool.name} · ${action.name} accepted an unknown key`).toContain(`"${UNKNOWN_KEY}" is not a field of this tool`);
          checked += 1;
          if (action.required.length > 0) continue;
          for (const field of every) {
            if (action.fields.includes(field) || !acceptsText(properties[field])) continue;
            const answer = await call(tool.name, { action: action.name, [field]: 'x' });
            expect(answer.isError, `${tool.name} · ${action.name} accepted ${field}`).toBe(true);
            expect(answer.text, `${tool.name} · ${action.name} on ${field}`).toMatch(
              new RegExp(`"${field}" is not a field of (this tool|${action.name}; it belongs to )`),
            );
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThan(70);
    });
  });

  it('every action that requires a field refuses the call without it and names the field', async () => {
    await withSurface(async (call, _tools, server) => {
      let checked = 0;
      for (const tool of surfaceManifest(server)) {
        for (const action of tool.actions) {
          if (action.required.length === 0) continue;
          const answer = await call(tool.name, { action: action.name });
          expect(answer.isError, `${tool.name} · ${action.name} ran without ${action.required.join(', ')}`).toBe(true);
          for (const field of action.required) {
            expect(answer.text, `${tool.name} · ${action.name} does not name ${field}`).toContain(`${field}:`);
          }
          expect(answer.text).toContain(`Fields of ${action.name}:`);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(20);
    });
  });

  it('an action that moved to the write or read twin names the tool that offers it now', async () => {
    await withSurface(async (call) => {
      for (const [name, action, target] of [
        ['personas', 'create', 'personas_write'],
        ['personas_write', 'get', 'personas'],
        ['accounts', 'disconnect', 'accounts_write'],
        ['schedules', 'cancel', 'schedules_write'],
        ['prompts', 'update', 'prompts_write'],
        ['scripts', 'release', 'scripts_write'],
        ['pipeline_posts', 'claim', 'pipeline_posts_write'],
        ['persona_skills', 'create', 'persona_skills_write'],
        ['persona_personality', 'set', 'persona_personality_write'],
        ['tool_config', 'save', 'tool_config_write'],
      ] as const) {
        const answer = await call(name, { action });
        expect(answer.isError, `${name} still offers ${action}`).toBe(true);
        expect(answer.text).toContain(`It moved: call ${target} with action ${action}.`);
      }
    });
  });

  it('never tells the caller a prompt decision is required when naming neither is accepted', async () => {
    await withSurface(async (_call, tools) => {
      for (const tool of tools) {
        const advertised = JSON.stringify(tool);
        expect(advertised, `${tool.name} still requires a prompt decision`).not.toContain('exactly one of promptVersionId');
        expect(advertised, `${tool.name} still requires noPrompt`).not.toContain('noPrompt true with mode asap');
      }
    });
  });

  it('a tool with a single action runs it without the action field', async () => {
    await withSurface(async (call) => {
      const answer = await call('experiments', { window: '7d' });
      expect(answer.text).not.toContain('Unknown action');
    });
  });

  it('publish actions take persona and accounts by name or id, and accept the ids under the old names', async () => {
    await withSurface(async (call, tools) => {
      const publish = tools.find((tool) => tool.name === 'publish_video');
      const properties = publish?.inputSchema.properties ?? {};
      expect(properties).toHaveProperty('persona');
      expect(properties).toHaveProperty('accounts');
      expect(properties).not.toHaveProperty('personaId');
      expect(properties).not.toHaveProperty('accountIds');
      for (const [tool, field] of [['insights', 'persona'], ['experiments', 'persona'], ['pipeline_posts', 'persona']] as const) {
        const advertised = tools.find((candidate) => candidate.name === tool)?.inputSchema.properties ?? {};
        expect(advertised, `${tool} takes ${field} by name or id`).toHaveProperty(field);
        expect(advertised, `${tool} still advertises ${field}Id`).not.toHaveProperty(`${field}Id`);
      }
    });
  });
});
