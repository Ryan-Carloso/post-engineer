import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { createPostEngineerMcpServer } from '../index.js';
import type { PostEngineerClient } from '../client.js';
import {
  POINTER_HISTORY,
  POINTER_IMAGES,
  POINTER_PERSONA_ACCOUNTS,
  POINTER_PIPELINE,
  POINTER_POSTS_SCHEDULES,
  ROUTING_LIFECYCLE,
  SERVER_INSTRUCTIONS,
  TESTING_FOLLOW_UPS,
  TESTING_KNOBS,
  TESTING_PROMPT_FLOW,
  TESTING_SAMPLE_RULES,
  TESTING_WHEN,
} from '../server-instructions.js';

type Transport = 'stdio' | 'http';

const LIFECYCLE_TOOLS = ['publish_video', 'schedules', 'schedules_write', 'posts', 'insights', 'experiments'];

const ACTION_REFERENCE = /([a-z_]+) \(action: ([a-z_]+)\)/g;

interface Connected {
  instructions: string | undefined;
  tools: Map<string, Tool>;
}

async function connect(transport: Transport): Promise<Connected> {
  const server = createPostEngineerMcpServer({} as unknown as PostEngineerClient, transport);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  try {
    const { tools } = await mcp.listTools();
    return { instructions: mcp.getInstructions(), tools: new Map(tools.map((tool) => [tool.name, tool])) };
  } finally {
    await mcp.close();
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function actionsOf(tool: Tool | undefined): string[] {
  const properties = tool?.inputSchema.properties;
  if (typeof properties !== 'object' || properties === null) return [];
  if (!('action' in properties)) return [];
  const action = properties.action;
  if (typeof action !== 'object' || action === null || !('enum' in action)) return [];
  return isStringArray(action.enum) ? action.enum : [];
}

function actionReferences(text: string): Array<{ tool: string; action: string }> {
  return [...text.matchAll(ACTION_REFERENCE)].map((match) => ({ tool: match[1] ?? '', action: match[2] ?? '' }));
}

describe.each(['stdio', 'http'] as const)('server instructions on the %s server', (transport) => {
  it('hands the client exactly SERVER_INSTRUCTIONS at initialize', async () => {
    const { instructions } = await connect(transport);
    expect(instructions).toBe(SERVER_INSTRUCTIONS);
  });

  it('only references tool actions that the tool really offers', async () => {
    const { tools } = await connect(transport);
    const references = actionReferences(SERVER_INSTRUCTIONS);
    expect(references.length).toBeGreaterThan(0);
    for (const { tool, action } of references) {
      expect(actionsOf(tools.get(tool)), `${tool} (action: ${action})`).toContain(action);
    }
  });

  it('names every job tool of the lifecycle, and each is a registered tool', async () => {
    const { tools } = await connect(transport);
    for (const name of LIFECYCLE_TOOLS) {
      expect(tools.has(name), `${name} is registered`).toBe(true);
      const clause = `; ${name} `;
      const firstClause = `: ${name} `;
      expect(ROUTING_LIFECYCLE.includes(clause) || ROUTING_LIFECYCLE.includes(firstClause), `${name} has its own lifecycle clause`).toBe(true);
    }
  });

  it('answers where a scheduled post vs a slot lives', () => {
    expect(SERVER_INSTRUCTIONS).toContain(POINTER_POSTS_SCHEDULES);
    expect(POINTER_POSTS_SCHEDULES).toContain('use posts');
    expect(POINTER_POSTS_SCHEDULES).toContain('use schedules');
    expect(POINTER_POSTS_SCHEDULES).toContain('use schedules_write');
  });

  it('answers where the persona pipeline lives', () => {
    expect(SERVER_INSTRUCTIONS).toContain(POINTER_PIPELINE);
    expect(POINTER_PIPELINE).toContain('pipeline_posts_write (action: enqueue)');
    expect(POINTER_PIPELINE).toContain('personas (action: get_pipeline)');
    expect(POINTER_PIPELINE).toContain('personas_write (action: set_pipeline)');
    expect(POINTER_PIPELINE).toContain('pipeline_posts_write (action: claim)');
    expect(POINTER_PIPELINE).toContain('pipeline_posts_write (action: submit)');
    expect(POINTER_PIPELINE).toContain('pipeline_posts (action: queue)');
  });

  it('answers where to rebind persona accounts', () => {
    expect(SERVER_INSTRUCTIONS).toContain(POINTER_PERSONA_ACCOUNTS);
    expect(POINTER_PERSONA_ACCOUNTS).toContain('accounts_write (action: set_persona_publishing)');
  });

  it('answers where the persona photo and identity card live', () => {
    expect(SERVER_INSTRUCTIONS).toContain(POINTER_IMAGES);
    expect(POINTER_IMAGES).toContain('persona_media');
    expect(POINTER_IMAGES).toContain('personas_write (action: create or update)');
  });

  it('answers where post status lives', () => {
    expect(SERVER_INSTRUCTIONS).toContain(POINTER_HISTORY);
    expect(SERVER_INSTRUCTIONS).toContain('posts (action: list)');
  });

  it('says that generation is gone and that beta seats gate publishing', () => {
    expect(SERVER_INSTRUCTIONS).toContain('It does not generate video');
    expect(SERVER_INSTRUCTIONS).toContain('BETA_ACCESS_REQUIRED');
    expect(SERVER_INSTRUCTIONS).toContain('the first 30 accounts are admitted at signup');
  });

  describe('prompt test flow', () => {
    it('routes a test to the versions → promptVersionId → results flow', () => {
      const get = TESTING_PROMPT_FLOW.indexOf('prompts (action: get)');
      const pass = TESTING_PROMPT_FLOW.indexOf('promptVersionId');
      const read = TESTING_PROMPT_FLOW.indexOf('experiments (action: results)');
      expect(SERVER_INSTRUCTIONS).toContain(TESTING_PROMPT_FLOW);
      expect(get).toBeGreaterThan(-1);
      expect(pass).toBeGreaterThan(get);
      expect(read).toBeGreaterThan(pass);
    });

    it('does not route to an experiments create action', () => {
      expect(SERVER_INSTRUCTIONS).not.toContain('experiments (action: create)');
      expect(SERVER_INSTRUCTIONS).not.toContain('create an experiment');
    });
  });

  it('states the sample-size rules', () => {
    expect(TESTING_SAMPLE_RULES).toContain('at least 10');
    expect(TESTING_SAMPLE_RULES).toContain('fewer than 5');
    expect(TESTING_SAMPLE_RULES).toContain('only when results labels it clear');
    expect(SERVER_INSTRUCTIONS).toContain(TESTING_SAMPLE_RULES);
  });

  it('keeps one small automatic test running on a persona routine', () => {
    expect(SERVER_INSTRUCTIONS).toContain(TESTING_WHEN);
    expect(TESTING_WHEN).toContain('one small automatic test');
    expect(TESTING_WHEN).toContain('just publish this one');
    expect(TESTING_WHEN).toContain('Never only repeat the proven formula');
  });

  it('points other comparisons at post_metrics', () => {
    expect(SERVER_INSTRUCTIONS).toContain(TESTING_KNOBS);
    expect(TESTING_KNOBS).toContain('insights (action: post_metrics)');
  });

  it('explains the no prompt baseline group', () => {
    expect(TESTING_KNOBS).toContain('"no prompt" baseline');
  });

  it('answers the follow-up questions after a test', () => {
    expect(SERVER_INSTRUCTIONS).toContain(TESTING_FOLLOW_UPS);
    expect(TESTING_FOLLOW_UPS).toContain('prompts_write (action: restore)');
  });

  it('points the persona tool at accounts for rebinding publishing accounts', async () => {
    const { tools } = await connect(transport);
    expect(tools.get('personas')?.description).toContain(POINTER_PERSONA_ACCOUNTS);
    expect(tools.get('personas')?.description).toContain('accounts_write (action: set_persona_publishing)');
  });

  it('points persona_media at the write that sets the card, not at itself', async () => {
    const { tools } = await connect(transport);
    expect(tools.get('persona_media')?.description).toContain('personas_write (action: update) identityCard');
    expect(tools.get('persona_media')?.description).not.toContain(POINTER_IMAGES);
    expect(tools.get('personas')?.description).toContain(POINTER_IMAGES);
  });

  it('routes posts, schedules and their writes at each other without naming itself', async () => {
    const { tools } = await connect(transport);
    expect(tools.get('posts')?.description).toContain('schedules_write');
    expect(tools.get('schedules')?.description).toContain('schedules_write');
    expect(tools.get('schedules_write')?.description).toContain('posts (action: get)');
    for (const name of ['posts', 'schedules', 'schedules_write']) {
      expect(tools.get(name)?.description, `${name} repeats the routing sentence about itself`).not.toContain(POINTER_POSTS_SCHEDULES);
    }
  });

  it('only references tool actions that exist, in every tool description and every field description', async () => {
    const { tools } = await connect(transport);
    let checked = 0;
    for (const [name, tool] of tools) {
      for (const { tool: referenced, action } of actionReferences(`${tool.description ?? ''} ${JSON.stringify(tool.inputSchema)}`)) {
        expect(tools.has(referenced), `${name} names a tool that is not registered: ${referenced}`).toBe(true);
        expect(actionsOf(tools.get(referenced)), `${name}: ${referenced} (action: ${action})`).toContain(action);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});
