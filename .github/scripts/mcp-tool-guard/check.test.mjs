import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ALLOWLIST_PATH,
  MIN_REASON_LENGTH,
  MIN_TOOL_NAME_LENGTH,
  STRICT_SCHEMA,
  TOOL_NAME,
  VERB_NAMED_WRITE_TOOLS,
  formatViolations,
  inspect,
  parseAllowlist,
  writesByName,
} from './check.mjs';
import { readOnlyHintOf, scanSource, selectSources } from './scan.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** A registration that satisfies every rule, so each test can break exactly one thing. */
function goodFinding(overrides = {}) {
  return {
    file: 'apps/mcp/src/intent-personas.ts',
    line: 10,
    kind: 'registerActionTool',
    tool: 'personas',
    hasAnnotations: true,
    readOnly: true,
    hintDecided: true,
    hasInputSchema: false,
    strictPlumbing: true,
    ...overrides,
  };
}

function messages(findings, allowlist = { entries: [] }) {
  return inspect(findings, allowlist).map((violation) => `${violation.tool}: ${violation.message}`);
}

function expectMentioning(findings, needle, allowlist = { entries: [] }) {
  const found = messages(findings, allowlist);
  assert.ok(
    found.some((message) => message.includes(needle)),
    `expected a violation mentioning "${needle}", got:\n${found.join('\n') || '(none)'}`,
  );
}

describe('a tool that cannot be told apart is refused', () => {
  it('refuses a registration with no annotations', () => {
    expectMentioning([goodFinding({ hasAnnotations: false })], 'registers no annotations');
  });

  it('refuses annotations it cannot read as read-only or destructive', () => {
    expectMentioning([goodFinding({ hintDecided: false, readOnly: undefined })], 'names neither READ_ONLY nor DESTRUCTIVE');
  });

  it('refuses an options argument it cannot read', () => {
    expectMentioning([goodFinding({ problem: 'unreadable-options' })], 'cannot prove anything about it');
  });
});

describe('the name says what the call can do', () => {
  it('refuses a name that is not lowercase snake_case', () => {
    expectMentioning([goodFinding({ tool: 'Personas' })], 'is not lowercase snake_case');
  });

  it('refuses a name too short to mean anything', () => {
    expectMentioning([goodFinding({ tool: 'ab' })], `shorter than ${MIN_TOOL_NAME_LENGTH}`);
  });

  it('refuses a write tool that does not end with _write', () => {
    expectMentioning([goodFinding({ tool: 'personas_edit', readOnly: false })], 'end it with _write');
  });

  it('refuses a read tool named like a write', () => {
    expectMentioning([goodFinding({ tool: 'personas_write', readOnly: true })], 'annotated read-only but named after a write');
  });

  it('refuses annotations that spread one set and override the hint', () => {
    expectMentioning(
      [goodFinding({ hintDecided: false, readOnly: undefined, hintReason: 'spread-and-override' })],
      'spreads one annotation set and overrides readOnlyHint',
    );
  });

  it('accepts the verb-named write tools', () => {
    assert.deepEqual(messages([goodFinding({ tool: 'publish_video', readOnly: false })]), []);
  });
});

describe('a key the caller sends is never dropped', () => {
  it('refuses a schema that strips unknown keys', () => {
    const finding = goodFinding({ tool: 'search_tool', readOnly: true, hasInputSchema: true, inputSchema: 'z.object({ query: z.string() })' });
    expectMentioning([finding], 'is stripped without an error');
  });

  it('accepts strictObject and .strict()', () => {
    for (const schema of ['z.strictObject({})', 'z.object({}).strict()']) {
      assert.deepEqual(messages([goodFinding({ tool: 'search_tool', readOnly: true, hasInputSchema: true, inputSchema: schema })]), [], schema);
    }
  });

  it('refuses looseObject, which lets every unknown key through', () => {
    const finding = goodFinding({ tool: 'search_tool', readOnly: true, hasInputSchema: true, inputSchema: 'z.looseObject({})' });
    expectMentioning([finding], 'is not strictObject or .strict()');
  });

  it('refuses an action tool that builds its own schema instead of the strict plumbing', () => {
    expectMentioning([goodFinding({ strictPlumbing: false })], 'builds the tool schema itself');
  });
});

describe('the allowlist is a written decision, not a hiding place', () => {
  it('skips an allowlisted tool', () => {
    const allowlist = { entries: [{ tool: 'legacy_tool', reason: 'kept for one release while callers move over' }] };
    assert.deepEqual(messages([goodFinding({ tool: 'legacy_tool', hasAnnotations: false })], allowlist), []);
  });

  it('refuses an allowlist entry that no registration uses', () => {
    const allowlist = { entries: [{ tool: 'ghost_tool', reason: 'it was removed but the entry stayed behind' }] };
    expectMentioning([goodFinding()], 'is allowlisted but no registration uses it', allowlist);
  });

  it('refuses an entry with no reason worth reading', () => {
    const { problems } = parseAllowlist({ entries: [{ tool: 'x', reason: 'because' }] });
    assert.ok(problems.some((problem) => problem.includes(`at least ${MIN_REASON_LENGTH} characters`)));
  });

  it('refuses an allowlist that is not an object of entries', () => {
    assert.ok(parseAllowlist([]).problems.some((problem) => problem.includes('must be an object')));
    assert.ok(parseAllowlist({ entries: 'none' }).problems.some((problem) => problem.includes('entries must be an array')));
  });

  it('accepts the allowlist in this repository', () => {
    assert.deepEqual(parseAllowlist(JSON.parse(readFileSync(join(ROOT, ALLOWLIST_PATH), 'utf8'))).problems, []);
  });
});

describe('the scan reads the real registrations', () => {
  it('finds every tool of this MCP server and nothing invented', () => {
    const files = selectSources(['apps/mcp/src/intent-personas.ts', 'apps/mcp/src/tools-prompts.ts']);
    const tools = files.flatMap((path) => scanSource(join(ROOT, path), path)).filter((finding) => finding.plumbing !== true);
    const names = tools.map((finding) => finding.tool).sort();
    assert.ok(names.includes('personas'), names.join(', '));
    assert.ok(names.includes('personas_write'), names.join(', '));
    assert.ok(names.includes('prompts_write'), names.join(', '));
  });

  it('sees every tool that takes its plumbing from action-tool.ts', () => {
    const found = scanSource(join(ROOT, 'apps/mcp/src/intent-library.ts'), 'apps/mcp/src/intent-library.ts');
    const registered = found.filter((finding) => finding.plumbing !== true);
    assert.ok(registered.length >= 4, String(registered.length));
    assert.ok(registered.every((finding) => finding.strictPlumbing === true), JSON.stringify(registered.map((f) => [f.tool, f.strictPlumbing])));
  });

  it('treats a helper that forwards its own parameter as plumbing, not as a tool', () => {
    const found = scanSource(join(ROOT, 'apps/mcp/src/action-tool.ts'), 'apps/mcp/src/action-tool.ts');
    assert.ok(found.length > 0, 'action-tool.ts registers a tool through a forwarded name');
    assert.ok(found.every((finding) => finding.plumbing === true), JSON.stringify(found));
  });

  it('reads the read/write intent out of the shared annotation constants', () => {
    const found = scanSource(join(ROOT, 'apps/mcp/src/intent-personas.ts'), 'apps/mcp/src/intent-personas.ts');
    const byTool = new Map(found.map((finding) => [finding.tool, finding]));
    assert.equal(byTool.get('personas')?.readOnly, true);
    assert.equal(byTool.get('personas_write')?.readOnly, false);
  });

  it('ignores tests, fixtures and build output', () => {
    const selected = selectSources([
      'apps/mcp/src/index.ts',
      'apps/mcp/src/__tests__/index.test.ts',
      'apps/mcp/dist/index.js',
      'apps/mcp/node_modules/x.ts',
      'docs/readme.md',
      'shared/contracts/providers.ts',
    ]);
    assert.deepEqual(selected, ['apps/mcp/src/index.ts', 'shared/contracts/providers.ts']);
  });
});

describe('the rules agree with their helpers', () => {
  it('treats the declared verbs as writes', () => {
    for (const name of VERB_NAMED_WRITE_TOOLS) assert.equal(writesByName(name), true, name);
    assert.equal(writesByName('personas'), false);
    assert.equal(writesByName('personas_write'), true);
  });

  it('matches the schema calls the server really uses', () => {
    assert.ok(!STRICT_SCHEMA.test('z.looseObject(shape)'), 'looseObject passa chave desconhecida');
    assert.ok(!STRICT_SCHEMA.test('z.object(shape)'));
    assert.ok(STRICT_SCHEMA.test('z.object(shape).strict()'));
    assert.equal(readOnlyHintOf({ getText: () => 'READ_ONLY' }, undefined).readOnly, true);
    assert.equal(readOnlyHintOf({ getText: () => 'DESTRUCTIVE' }, undefined).readOnly, false);
    assert.equal(readOnlyHintOf({ getText: () => 'READ_ONLY, DESTRUCTIVE' }, undefined).decided, false);
    assert.equal(readOnlyHintOf(undefined, undefined).decided, false);
  });

  it('keeps the tool-name pattern strict enough to matter', () => {
    assert.ok(TOOL_NAME.test('persona_memory_write'));
    for (const bad of ['Personas', 'personas-write', '_personas', '1personas', 'personas write']) {
      assert.ok(!TOOL_NAME.test(bad), bad);
    }
  });

  it('prints a violation with the file and the line', () => {
    assert.match(formatViolations([{ file: 'a.ts', line: 7, tool: 'personas', message: 'broke' }]), /a\.ts:7 personas: broke/);
  });
});
