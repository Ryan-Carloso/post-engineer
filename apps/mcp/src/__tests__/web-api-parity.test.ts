import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PostEngineerClient } from '../client.js';
import { createPostEngineerMcpServer } from '../index.js';
import { findRepoRoot } from './repo-root.js';
import { callToolRecordingRequests, requestReaches, type RecordedRequest } from './parity/behaviour.js';
import { buildMcpCallGraph } from './parity/mcp-calls.js';
import { EndpointMappingSchema, endpointToolNames, uncoveredEndpoints, verifyMapping } from './parity/mappings.js';
import { ParityDataSchema, verifyExclusion, type VerifyContext } from './parity/exclusions.js';
import { readRouteFile, type HandlerFacts, type RouteFile } from './parity/route-facts.js';

const here = dirname(fileURLToPath(import.meta.url));
const mcpSrcDir = join(findRepoRoot(import.meta.url), 'apps', 'mcp', 'src');
const webDir = join(findRepoRoot(import.meta.url), 'apps', 'web');
const webAppDir = join(webDir, 'app');
const apiDir = join(webAppDir, 'api');
const PARITY: z.infer<typeof ParityDataSchema> = ParityDataSchema.parse(
  JSON.parse(readFileSync(join(here, 'parity-exclusions.json'), 'utf8')),
);
const EXCLUDED_ENDPOINTS = PARITY.exclusions;

const ENDPOINT_MAPPING = EndpointMappingSchema.parse(
  JSON.parse(readFileSync(join(here, 'parity-endpoint-tools.json'), 'utf8')),
);
const ENDPOINT_TOOLS = endpointToolNames(ENDPOINT_MAPPING);

const SampleSchema = z.object({ args: z.record(z.string(), z.unknown()), responses: z.record(z.string(), z.unknown()).optional() }).strict();
const ACTION_SAMPLES: Record<string, Array<z.infer<typeof SampleSchema>>> = z
  .record(z.string(), z.array(SampleSchema).min(1))
  .parse(JSON.parse(readFileSync(join(here, 'parity-action-samples.json'), 'utf8')));

const TEMP_DIR = mkdtempSync(join(tmpdir(), 'parity-samples-'));
afterAll(() => rmSync(TEMP_DIR, { recursive: true, force: true }));

function withTempFiles(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(/\{\{tmp:([\w.-]+)\}\}/g, (_match, name: string) => {
      const file = join(TEMP_DIR, name);
      writeFileSync(file, name.endsWith('.png') ? Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') : 'sample');
      return file;
    });
  }
  if (Array.isArray(value)) return value.map(withTempFiles);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withTempFiles(inner)]));
  }
  return value;
}

const WEBLESS_TOOLS: Record<string, string> = { skills: 'reads the official skills bundled with the MCP package; no web endpoint' };

function collectFiles(dir: string, accept: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') out.push(...collectFiles(full, accept));
    } else if (entry.isFile() && accept(entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

interface DiscoveredHandler {
  route: RouteFile;
  handler: HandlerFacts;
}

function isWorkerCallbackRoute(file: string): boolean {
  const apiRelative = relative(apiDir, dirname(file));
  return apiRelative === 'internal' || apiRelative.startsWith(`internal${sep}`);
}

function discoverEndpoints(): Map<string, DiscoveredHandler> {
  const endpoints = new Map<string, DiscoveredHandler>();
  for (const file of collectFiles(apiDir, (name) => name === 'route.ts')) {
    if (isWorkerCallbackRoute(file)) continue;
    const route = readRouteFile(file, readFileSync(file, 'utf8'));
    if (route.handlers.length === 0) {
      throw new Error(
        `${file}: no exported handler with a withApiErrorReporting label found; every API handler must be labelled so parity discovery sees it`,
      );
    }
    const expectedPath = `/${relative(webAppDir, dirname(file)).split(sep).join('/')}`;
    for (const handler of route.handlers) {
      const [labelMethod, ...rest] = handler.label.split(' ');
      if (labelMethod !== handler.method) {
        throw new Error(
          `${file}: withApiErrorReporting label method ${labelMethod} does not match exported handler ${handler.method}`,
        );
      }
      if (rest.join(' ') !== expectedPath) {
        throw new Error(
          `${file}: withApiErrorReporting label path ${rest.join(' ')} does not match file-derived path ${expectedPath}`,
        );
      }
      endpoints.set(handler.label, { route, handler });
    }
  }
  return endpoints;
}

const endpoints = discoverEndpoints();
const discovered = [...endpoints.keys()].sort();
const graph = buildMcpCallGraph(
  collectFiles(mcpSrcDir, (name) => name.endsWith('.ts')).map((file) => ({
    file,
    text: readFileSync(file, 'utf8'),
  })),
);
const toolNames = graph.tools;
const mappedTools = new Set(Object.values(ENDPOINT_TOOLS).flat());
const registeredTools = new Set(toolNames);

function libSource(specifier: string): string | undefined {
  if (!specifier.startsWith('@/lib/')) return undefined;
  const file = join(webDir, 'lib', `${specifier.slice('@/lib/'.length)}.ts`);
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

function importSource(specifier: string, fromFile: string): { file: string; text: string } | undefined {
  const base = specifier.startsWith('@/')
    ? join(webDir, specifier.slice(2))
    : join(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.js`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return { file: candidate, text: readFileSync(candidate, 'utf8') };
  }
  return undefined;
}

const context: VerifyContext = {
  route: (key) => endpoints.get(key),
  libSource,
  importSource,
  endpointTools: ENDPOINT_TOOLS,
  graph,
  opsPublic: PARITY.opsPublic,
};

describe('Web -> MCP parity', () => {
  it('discovers web endpoints and registered MCP tools', () => {
    expect(discovered.length).toBeGreaterThan(0);
    expect(toolNames.length).toBeGreaterThan(0);
  });

  it('maps every user-facing endpoint to an MCP tool or a typed exclusion', () => {
    const uncovered = uncoveredEndpoints(discovered, ENDPOINT_MAPPING, EXCLUDED_ENDPOINTS);
    expect(
      uncovered,
      `New web endpoint(s) with no MCP coverage. Make the intent tool that serves it call the endpoint (a new action of an existing tool, not a tool per endpoint) and map { tool, action } in parity-endpoint-tools.json: ${uncovered.join(', ')}`,
    ).toEqual([]);
  });

  it('has no mapping or exclusion for an endpoint that no longer exists', () => {
    const known = new Set(discovered);
    const stale = [...Object.keys(ENDPOINT_MAPPING), ...Object.keys(EXCLUDED_ENDPOINTS)].filter(
      (key) => !known.has(key),
    );
    expect(stale, `Stale parity entries for removed endpoints: ${stale.join(', ')}`).toEqual([]);
  });

  it('never maps and excludes the same endpoint', () => {
    const overlap = Object.keys(ENDPOINT_MAPPING).filter((key) => key in EXCLUDED_ENDPOINTS);
    expect(overlap).toEqual([]);
  });

  it('maps only to tools registered in the MCP server', () => {
    const unknown = [...mappedTools].filter((tool) => !registeredTools.has(tool));
    expect(unknown, `Mapped tools not registered in the MCP server: ${unknown.join(', ')}`).toEqual([]);
  });

  it('proves every mapping: each mapped tool (or action) calls its endpoint (same method and path)', () => {
    const unproven = Object.entries(ENDPOINT_MAPPING).flatMap(([key, entries]) => verifyMapping(key, entries, graph));
    expect(unproven, `Mapping(s) the MCP sources do not back:\n${unproven.join('\n')}`).toEqual([]);
  });

  const mappedActions = Object.entries(ENDPOINT_MAPPING).flatMap(([key, entries]) =>
    entries.flatMap((entry) => (entry.action === undefined ? [] : [{ key, tool: entry.tool, action: entry.action }])),
  );

  it.each(mappedActions)('invoking $tool · $action sends the request for $key', async ({ key, tool, action }) => {
    const samples = ACTION_SAMPLES[`${tool}.${action}`];
    expect(samples, `Add samples for ${tool}.${action} to parity-action-samples.json`).toBeDefined();
    const recorded: RecordedRequest[] = [];
    for (const sample of samples ?? []) {
      expect(sample.args.action, `${tool}.${action} sample must select the action`).toBe(action);
      const server = createPostEngineerMcpServer(new PostEngineerClient({ apiKey: 'parity-proof' }), 'stdio');
      const args = withTempFiles(sample.args);
      recorded.push(...(await callToolRecordingRequests(server, tool, typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {}, sample.responses)));
    }
    expect(requestReaches(recorded, key), `${tool}.${action} sent ${JSON.stringify(recorded)}, not ${key}`).toBe(true);
  });

  it('keeps an action sample only for a mapped action', () => {
    const mapped = new Set(mappedActions.map(({ tool, action }) => `${tool}.${action}`));
    expect(Object.keys(ACTION_SAMPLES).filter((name) => !mapped.has(name))).toEqual([]);
  });

  it('covers every registered MCP tool with at least one endpoint or a webless declaration', () => {
    const uncovered = toolNames.filter(
      (tool) => !mappedTools.has(tool) && !(tool in WEBLESS_TOOLS),
    );
    expect(
      uncovered,
      `Registered MCP tool(s) with no backing web endpoint. Map them in parity-endpoint-tools.json or declare them in WEBLESS_TOOLS: ${uncovered.join(', ')}`,
    ).toEqual([]);
  });

  it('declares webless tools that are actually registered', () => {
    const unknown = Object.keys(WEBLESS_TOOLS).filter((tool) => !registeredTools.has(tool));
    expect(unknown).toEqual([]);
  });

  it.each(Object.entries(EXCLUDED_ENDPOINTS))(
    'verifies the %s exclusion against its route',
    (key, exclusion) => {
      expect(verifyExclusion(key, exclusion, context)).toEqual([]);
    },
  );

  it('keeps the ops-public list closed and in sync with the exclusions', () => {
    const declared = Object.entries(EXCLUDED_ENDPOINTS)
      .filter(([, exclusion]) => exclusion.kind === 'ops-public')
      .map(([key]) => key)
      .sort();
    expect(declared).toEqual([...PARITY.opsPublic].sort());
  });
});
