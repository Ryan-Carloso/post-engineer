import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  BASELINE_PATH,
  MIN_DESCRIPTION_LENGTH,
  README_PATH,
  REQUIRED_FIELDS_HEADING,
  SYNONYM_GROUPS,
  VERB_NAMED_WRITE_TOOLS,
  docsViolations,
  inspect,
  measuredBytes,
  HINTS,
  parseBaseline,
  probeViolations,
  requiredLineViolations,
  writesByName,
} from './check.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

function goodTool(overrides = {}) {
  return {
    name: 'personas',
    description: `Read personas. ${REQUIRED_FIELDS_HEADING} list (no required fields).`,
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list'], description: 'What to do.' },
        persona: { type: 'string', description: 'The persona, by name or id.' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true, title: 'Read personas' },
    ...overrides,
  };
}

function messages(tools, baseline = {}) {
  return inspect(tools, baseline).map((violation) => `${violation.tool}: ${violation.message}`);
}

function expectMentioning(tools, needle, baseline = {}) {
  const found = messages(tools, baseline);
  assert.ok(
    found.some((message) => message.includes(needle)),
    `expected a violation mentioning "${needle}", got:\n${found.join('\n') || '(none)'}`,
  );
}

describe('a surface that breaks the contract is refused', () => {
  it('refuses an empty surface instead of passing quietly', () => {
    expectMentioning([], 'advertised no tools');
  });

  it('refuses a tool with no readOnlyHint', () => {
    expectMentioning([goodTool({ annotations: { title: 'Read personas' } })], 'advertises no readOnlyHint');
  });

  it('refuses hints that are not opposites', () => {
    expectMentioning(
      [goodTool({ annotations: { readOnlyHint: true, destructiveHint: true, idempotentHint: true, openWorldHint: true, title: 'x' } })],
      'they must be opposites',
    );
  });

  it('refuses a write tool whose name does not say it writes', () => {
    expectMentioning([goodTool({ name: 'personas_edit', annotations: { readOnlyHint: false, destructiveHint: true, title: 'x' } })], 'end it with _write');
  });

  it('refuses a read tool named like a write', () => {
    expectMentioning([goodTool({ name: 'personas_write' })], 'is named after a write');
  });

  it('accepts the verb-named write tools it declares', () => {
    const tool = goodTool({
      name: 'publish_video',
      description: `Publish. ${REQUIRED_FIELDS_HEADING} from_file (path).`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true, title: 'Publish a video' },
    });
    assert.deepEqual(messages([tool]), []);
  });

  it('refuses a tool without a title', () => {
    expectMentioning(
      [goodTool({ annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } })],
      'has no annotations.title',
    );
  });

  it('refuses a description too short to teach anything', () => {
    expectMentioning([goodTool({ description: 'Read.' })], `minimum ${MIN_DESCRIPTION_LENGTH}`);
  });

  it('refuses a description that does not end with a period', () => {
    expectMentioning([goodTool({ description: `Read personas ${REQUIRED_FIELDS_HEADING} list (no required fields)` })], 'does not end with a period');
  });

  it('refuses a multi-action tool whose description hides the required fields', () => {
    const tool = goodTool({
      description: 'Read personas, and more, in a sentence long enough to pass the length rule on its own.',
    });
    tool.inputSchema.properties.action.enum = ['list', 'get'];
    expectMentioning([tool], `no "${REQUIRED_FIELDS_HEADING}" line`);
  });

  it('refuses an advertised field with no description', () => {
    const tool = goodTool();
    tool.inputSchema.properties.persona = { type: 'string' };
    expectMentioning([tool], 'without a description');
  });

  it('refuses the same field advertised under two names', () => {
    const tool = goodTool();
    tool.inputSchema.properties.personaId = { type: 'string', description: 'The persona id.' };
    expectMentioning([tool], 'they are the same field under two names');
  });

  it('refuses a description pointing at a tool that does not exist', () => {
    expectMentioning([goodTool({ description: `Read. Call accounts (action: list) first. ${REQUIRED_FIELDS_HEADING} list (no required fields).` })], 'which the server does not offer');
  });

  it('refuses a description pointing at an action the tool does not offer', () => {
    expectMentioning([goodTool({ description: `Read. Call personas (action: delete) first. ${REQUIRED_FIELDS_HEADING} list (no required fields).` })], 'which personas does not offer');
  });
});

describe('the byte budget only goes down', () => {
  const tool = goodTool();
  const measured = measuredBytes([tool]);

  it('passes when the surface fits the baseline', () => {
    assert.deepEqual(messages([tool], { totalBytes: measured.total, tools: measured.perTool }), []);
  });

  it('refuses a surface over the total budget and says by how much', () => {
    expectMentioning([tool], 'over the', { totalBytes: measured.total - 1, tools: measured.perTool });
  });

  it('refuses a tool that grew past its own entry', () => {
    const budget = { totalBytes: measured.total + 10, tools: { personas: measured.perTool.personas - 1 } };
    expectMentioning([tool], 'grew to', budget);
  });

  it('refuses a new tool that the baseline does not know', () => {
    expectMentioning([tool], 'is new', { totalBytes: measured.total, tools: {} });
  });

  it('refuses a baseline entry for a tool that is gone', () => {
    expectMentioning([tool], 'but the server no longer offers it', { totalBytes: measured.total, tools: { ...measured.perTool, gone: 10 } });
  });
});

describe('a key the tool does not take is never dropped', () => {
  it('refuses a tool that answered without an error', () => {
    const violations = probeViolations([{ tool: 'personas', action: 'list', isError: false, text: 'ok' }], 'unknown');
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /silently ignored/);
  });

  it('refuses an error that does not name the key', () => {
    const violations = probeViolations([{ tool: 'personas', action: 'list', isError: true, text: 'Invalid input' }], 'unknown');
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /without naming it/);
  });

  it('accepts an error that names the key under the tool and action prefix', () => {
    assert.deepEqual(
      probeViolations([{ tool: 'personas', action: 'list', isError: true, text: 'Error in personas · list: "unknown" is not a field of this tool' }], 'unknown'),
      [],
    );
  });

  it('refuses an error that names the key without the tool and action prefix', () => {
    const violations = probeViolations(
      [{ tool: 'personas', action: 'list', isError: true, text: '"unknown" is not a field of this tool' }],
      'unknown',
    );
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /does not start with "Error in personas · list:"/);
  });

  it('names the action a probe came from, so one silent action is findable among many', () => {
    const violations = probeViolations([{ tool: 'schedules_write', action: 'retry_slot', isError: false, text: 'ok' }], 'unknown');
    assert.equal(violations[0].tool, 'schedules_write · retry_slot');
  });
});

describe('the README is the copy of the surface a reader trusts', () => {
  const table = (rows) => ['# MCP', '', '| Tool | Actions | What it is for |', '|---|---|---|', ...rows].join('\n');
  const personas = goodTool();
  const posts = goodTool({
    name: 'posts',
    description: `Read posts. ${REQUIRED_FIELDS_HEADING} list (no required fields); get (id).`,
  });
  posts.inputSchema.properties.action.enum = ['list', 'get'];

  const docs = (readme) => docsViolations([personas, posts], readme).map((violation) => `${violation.tool}: ${violation.message}`);

  it('accepts a table that lists every action of every tool', () => {
    assert.deepEqual(docs(table(['| `personas` | `list` | Read them. |', '| `posts` | `list`, `get` | Read one. |'])), []);
  });

  it('refuses an action the table left out', () => {
    const found = docs(table(['| `personas` | `list` | Read them. |', '| `posts` | `list` | Read one. |']));
    assert.ok(found.some((message) => message.includes('does not list get')), found.join('\n'));
  });

  it('refuses an action the table invented', () => {
    const found = docs(table(['| `personas` | `list` | Read them. |', '| `posts` | `list`, `get`, `delete` | Read one. |']));
    assert.ok(found.some((message) => message.includes('lists delete, which the tool does not take')), found.join('\n'));
  });

  it('refuses a tool that is missing from the table', () => {
    const found = docs(table(['| `personas` | `list` | Read them. |']));
    assert.ok(found.some((message) => message.includes('is not in the table of')), found.join('\n'));
  });

  it('refuses a row for a tool that does not exist', () => {
    const found = docs(table(['| `personas` | `list` | Read them. |', '| `posts` | `list`, `get` | R. |', '| `ghost` | `x` | Gone. |']));
    assert.ok(found.some((message) => message.includes('the server does not offer it')), found.join('\n'));
  });

  it('refuses a README with no tools table at all', () => {
    assert.ok(docs('# just prose').some((message) => message.includes('the tools table is gone')));
  });

  it('reads the table in this repository and finds no drift', () => {
    const readme = readFileSync(join(ROOT, README_PATH), 'utf8');
    assert.ok(readme.includes('| Tool | Actions |'), `${README_PATH} still has the tools table`);
  });
});

describe('every hint is stated, so nothing is discovered by trying', () => {
  it('refuses a tool that leaves a hint out', () => {
    const tool = goodTool();
    tool.annotations = { readOnlyHint: true, destructiveHint: false, title: 'Read personas' };
    const found = inspect([tool], {}).map((violation) => violation.message);
    for (const hint of HINTS.filter((name) => !(name in tool.annotations))) {
      assert.ok(found.some((message) => message.includes(hint)), `${hint} is required, got:\n${found.join('\n')}`);
    }
    assert.ok(found.some((message) => message.includes('idempotentHint')), found.join('\n'));
  });

  it('accepts a tool that states all four', () => {
    const tool = goodTool();
    tool.annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: 'Read personas' };
    assert.deepEqual(inspect([tool], {}), []);
  });
});

describe('the required-fields line is checked against the manifest', () => {
  const manifest = [{ name: 'personas', readOnly: false, actions: [{ name: 'create', fields: ['name', 'accounts'], required: ['name', 'accounts'] }, { name: 'update', fields: ['persona', 'name'], required: ['persona'] }] }];
  const tool = (line) => goodTool({ name: 'personas', description: `Change personas. ${REQUIRED_FIELDS_HEADING} ${line}` });

  it('accepts a line that names every required field', () => {
    assert.deepEqual(requiredLineViolations([tool('create (name, accounts); update (persona)')], manifest), []);
  });

  it('refuses a line that hides a required field', () => {
    const found = requiredLineViolations([tool('create (name); update (persona)')], manifest);
    assert.ok(found.some((violation) => violation.message.includes('accounts')), JSON.stringify(found));
  });

  it('refuses a line that skips an action', () => {
    const found = requiredLineViolations([tool('create (name, accounts)')], manifest);
    assert.ok(found.some((violation) => violation.message.includes('does not mention update')), JSON.stringify(found));
  });

  it('accepts a condition the schema cannot express, as long as it names the fields', () => {
    const conditional = [{ name: 'personas', readOnly: false, actions: [{ name: 'update', fields: ['persona', 'name'], required: ['persona'] }] }];
    const two = goodTool({ name: 'personas', description: `Change. ${REQUIRED_FIELDS_HEADING} update (persona, and a name or a title)` });
    assert.deepEqual(requiredLineViolations([two], conditional), []);
  });
});

describe('the baseline file is validated, not trusted', () => {
  it('refuses a baseline without totalBytes', () => {
    assert.ok(parseBaseline({ tools: {} }).problems.some((problem) => problem.includes('totalBytes')));
  });

  it('refuses a baseline whose tool sizes are not numbers', () => {
    assert.ok(parseBaseline({ totalBytes: 1, tools: { personas: 'big' } }).problems.some((problem) => problem.includes('tools.personas')));
  });

  it('accepts the baseline in this repository', () => {
    const raw = JSON.parse(readFileSync(join(ROOT, BASELINE_PATH), 'utf8'));
    assert.deepEqual(parseBaseline(raw).problems, []);
    assert.equal(typeof raw.totalBytes, 'number');
    assert.ok(Object.keys(raw.tools).length > 0, 'the baseline lists at least one tool');
  });
});

describe('the naming helpers agree with the rules', () => {
  it('treats the declared verbs as writes', () => {
    for (const name of VERB_NAMED_WRITE_TOOLS) assert.equal(writesByName(name), true, name);
    assert.equal(writesByName('personas'), false);
    assert.equal(writesByName('personas_write'), true);
  });

  it('keeps the synonym groups in pairs', () => {
    for (const group of SYNONYM_GROUPS) assert.equal(group.length, 2, group.join('/'));
  });
});
