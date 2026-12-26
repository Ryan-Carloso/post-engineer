import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NATIVE_PROVIDERS } from '@/lib/contracts/providers';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const mappingPath = join(root, 'apps/mcp/src/__tests__/parity-endpoint-tools.json');
const specPath = join(root, 'apps/web/public/openapi.json');

type Spec = { paths: Record<string, Record<string, { operationId: string }>> };

const mapping: Record<string, Array<{ tool: string; action?: string }>> = JSON.parse(readFileSync(mappingPath, 'utf8'));
const spec: Spec = JSON.parse(readFileSync(specPath, 'utf8'));

const specKeys = (): string[] =>
  Object.entries(spec.paths).flatMap(([path, ops]) =>
    Object.keys(ops).map((method) => `${method.toUpperCase()} ${path}`),
  );

const toTemplated = (route: string): string => route.replace(/\[(?:\.\.\.)?(\w+)\]/g, '{$1}');

describe('public/openapi.json', () => {
  it('matches the generator output (run node apps/web/scripts/generate-openapi.mjs)', async () => {
    const generator: {
      buildSpec: (m: Record<string, Array<{ tool: string; action?: string }>>, version: string) => unknown;
      API_SPEC_VERSION: string;
    } = await import(join(root, 'apps/web/scripts/generate-openapi.mjs'));
    expect(spec).toEqual(generator.buildSpec(mapping, generator.API_SPEC_VERSION));
  });

  it('does not take its version from the MCP package', () => {
    const generatorSource = readFileSync(join(root, 'apps/web/scripts/generate-openapi.mjs'), 'utf8');
    expect(generatorSource.includes('apps/mcp/package.json')).toBe(false);
  });

  it('documents exactly the endpoints in the MCP parity mapping', () => {
    const expected = Object.keys(mapping).map((key) => {
      const [method, route] = key.split(' ');
      return `${method} ${toTemplated(route)}`;
    });
    expect(specKeys().sort()).toEqual(expected.sort());
  });

  it('points every documented endpoint at a real route file', () => {
    expect(Object.keys(mapping).length).toBeGreaterThan(0);
    for (const key of Object.keys(mapping)) {
      const route = key.split(' ')[1];
      const file = join(root, 'apps/web/app', route, 'route.ts');
      expect(existsSync(file), `${route} has no route.ts`).toBe(true);
    }
  });

  it('lists the same endpoints in api-documentation.txt as in the spec', () => {
    const doc = readFileSync(join(root, 'apps/web/public/api-documentation.txt'), 'utf8');
    const section = doc.split('ENDPOINTS (all require an API key)')[1].split('Not in this list')[0];
    const documented = [...section.matchAll(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/\S+)/gm)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(documented.length).toBeGreaterThan(0);
    expect(documented.sort()).toEqual(specKeys().sort());
  });

  it('resolves every $ref and attaches schemas only to mapped endpoints', async () => {
    const refs = [...JSON.stringify(spec).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map(
      (m) => m[1],
    );
    expect(refs.length).toBeGreaterThan(0);
    const components = (spec as unknown as { components: { schemas: Record<string, unknown> } })
      .components.schemas;
    for (const name of refs) expect(components[name], `missing schema ${name}`).toBeDefined();

    const schemasModule: { operationSchemas: Record<string, unknown> } = await import(
      join(root, 'apps/web/scripts/openapi-schemas.mjs')
    );
    for (const key of Object.keys(schemasModule.operationSchemas)) {
      expect(Object.keys(mapping), `${key} is not a mapped endpoint`).toContain(key);
    }
  });

  it('documents a JSON or binary success response for every operation', () => {
    const ops = Object.values(spec.paths).flatMap((methods) => Object.values(methods));
    for (const op of ops as unknown as Array<{ operationId: string; responses: Record<string, { content?: unknown }> }>) {
      const success = op.responses['200'] ?? op.responses['201'];
      expect(success?.content, `${op.operationId} has no typed success response`).toBeDefined();
      expect(JSON.stringify(success?.content)).not.toContain('#/components/schemas/Error');
    }
  });

  it('documents live creation and pairing mint as 201 success, not 200 or Error', () => {
    const ops = spec.paths as unknown as Record<
      string,
      Record<string, { responses: Record<string, { description: string; content?: unknown }> }>
    >;
    for (const [path, description] of [
      ['/api/live', 'Session created.'],
      ['/api/live/{id}/pairing', 'Pairing code minted.'],
    ] as const) {
      const responses = ops[path].post.responses;
      expect(responses['200']).toBeUndefined();
      expect(responses['201'].description).toBe(description);
      expect(JSON.stringify(responses['201'].content)).not.toContain('#/components/schemas/Error');
      expect(JSON.stringify(responses['201'].content)).toContain('pairingCode');
    }
    expect(JSON.stringify(ops['/api/live'].post)).toContain('One active live per user.');
    expect(JSON.stringify(ops['/api/live'].post)).toContain('Omitted when every destination failed.');
    expect(JSON.stringify(ops['/api/live'].post)).not.toContain('Null when every destination failed.');
  });

  it('documents a queued experiment test as 201 success, not 200 or Error', () => {
    const ops = spec.paths as unknown as Record<
      string,
      Record<string, { responses: Record<string, { description: string; content?: unknown }> }>
    >;
    const responses = ops['/api/experiments/tests'].post.responses;
    expect(responses['200']).toBeUndefined();
    expect(responses['201'].description).toBe('Test queued.');
    expect(JSON.stringify(responses['201'].content)).not.toContain('#/components/schemas/Error');
    expect(JSON.stringify(responses['201'].content)).toContain('"test"');
  });

  it('documents the route-specific statuses clients must handle', () => {
    const ops = spec.paths as unknown as Record<string, Record<string, { responses: Record<string, unknown> }>>;
    const statuses = (path: string, method: string): string[] => Object.keys(ops[path][method].responses);
    expect(statuses('/api/media/publish-existing', 'post')).toEqual(expect.arrayContaining(['402', '409', '410', '502']));
    expect(statuses('/api/videos/upload-url', 'post')).toEqual(expect.arrayContaining(['402', '413']));
    expect(statuses('/api/videos/publish-by-id', 'post')).toEqual(expect.arrayContaining(['402', '409']));
  });

  it('documents video script sources, query filters and 201 creation', () => {
    const ops = spec.paths as unknown as Record<
      string,
      Record<string, {
        parameters?: Array<{ name: string; schema: { enum?: string[]; format?: string } }>;
        responses: Record<string, { content?: unknown }>;
        requestBody?: { content: Record<string, { schema: { required?: string[]; properties: Record<string, { items?: { required?: string[] } }> } }> };
      }>
    >;
    const scripts = ops['/api/scripts'];
    expect(scripts?.get.parameters?.map((parameter) => parameter.name)).toEqual(['status', 'personaId']);
    expect(scripts?.get.parameters?.[0]?.schema.enum).toEqual(['ready', 'in_production', 'used', 'discarded']);
    const post = scripts?.post;
    expect(post?.responses['200']).toBeUndefined();
    expect(post?.responses['201']).toBeDefined();
    const requestSchema = post?.requestBody?.content['application/json'].schema;
    expect(requestSchema?.required).toContain('sources');
    expect(requestSchema?.properties.sources?.items?.required).toEqual(['url', 'title', 'excerpt']);
    const responseSchema = (post?.responses['201'].content as Record<string, { schema: { properties: { script: { properties: Record<string, unknown> } } } }>)['application/json'].schema;
    expect(responseSchema.properties.script.properties).toHaveProperty('sources');
    expect(responseSchema.properties.script.properties).toHaveProperty('sourcesVerifiedAt');
  });

  it('documents the optional persona filter of the experiments comparison', () => {
    const operation = (spec.paths['/api/experiments']?.get ?? {}) as {
      parameters?: Array<{ name: string; required: boolean; description?: string; schema: { format?: string } }>;
    };
    const persona = operation.parameters?.find((parameter) => parameter.name === 'personaId');
    expect(persona?.required).toBe(false);
    expect(persona?.schema.format).toBe('uuid');
    expect(persona?.description).toContain('Compare only the videos of this persona');
  });

  it('takes the native resync provider enum from the shared native list', () => {
    const operation = spec.paths['/api/schedule/slots/{slotId}/native/resync'].post as unknown as {
      requestBody: { content: Record<string, { schema: { properties: Record<string, { enum: string[] }> } }> };
    };
    expect(operation.requestBody.content['application/json'].schema.properties.provider.enum).toEqual([
      ...NATIVE_PROVIDERS,
    ]);
  });

  it('uses unique operation ids and Bearer security on every operation', () => {
    const ids = Object.values(spec.paths).flatMap((ops) =>
      Object.values(ops).map((op) => op.operationId),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(JSON.stringify(spec)).toContain('"bearerAuth"');
  });

  it('names an operation after its first mapping entry: <tool>_<action> for an action, <tool> otherwise', async () => {
    const generator: {
      buildSpec: (m: Record<string, Array<{ tool: string; action?: string }>>, version: string) => {
        paths: Record<string, Record<string, { operationId: string; summary: string }>>;
      };
    } = await import(join(root, 'apps/web/scripts/generate-openapi.mjs'));
    const built = generator.buildSpec(
      { 'GET /api/persona/list': [{ tool: 'personas', action: 'list' }], 'GET /api/billing/tokens': [{ tool: 'get_token_balance' }] },
      '0.0.0',
    );
    expect(built.paths['/api/persona/list'].get).toMatchObject({ operationId: 'get_personas_list', summary: 'personas list' });
    expect(built.paths['/api/billing/tokens'].get).toMatchObject({ operationId: 'get_get_token_balance', summary: 'get token balance' });
  });
});
