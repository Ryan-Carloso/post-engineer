import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ALLOWLIST_PATH, findViolations, parseAllowlist, run, selectSources } from './check.mjs';
import { scanSource } from './scan.mjs';

const EXAMPLE_FILE = 'apps/web/lib/example-pipeline-store.ts';

const PIPELINE_HOLE = `
  export async function createPipelinePost(supabase, input) {
    await supabase.from('scheduled_posts').insert({
      title: input.title,
      status: 'pending',
      pipeline_status: 'prompt',
    });
  }
  export async function schedulePipelinePost(supabase, patch) {
    patch.status = 'ready';
    await supabase.from('scheduled_posts').update(patch);
  }
`;

test('a pipeline-style insert and ready move without validation are violations', () => {
  const scans = [scanSource(EXAMPLE_FILE, PIPELINE_HOLE)];
  const violations = findViolations(scans, []);
  assert.deepEqual(
    violations.map((violation) => violation.message.split(' ')[0]),
    ['scheduled-posts-insert', 'status-assignment', 'scheduled-posts-update'],
  );
  assert.match(violations[0].message, /without reaching publish-required-field validation/);
});

test('validation in the same file makes the sink clean', () => {
  const text = `
    export async function create(supabase, fields) {
      validateRequiredAccountFields(fields);
      await supabase.from('scheduled_posts').insert({ status: 'pending' });
    }
  `;
  assert.deepEqual(findViolations([scanSource(EXAMPLE_FILE, text)], []), []);
});

test('validation reached through the local import closure makes the sink clean', () => {
  const sinkFile = 'apps/web/app/api/example/route.ts';
  const helperFile = 'apps/web/app/api/example/plan.ts';
  const scans = [
    scanSource(
      sinkFile,
      `
        import { assertPlan } from './plan';
        export async function POST(supabase, fields) {
          assertPlan(fields);
          await supabase.from('scheduled_posts').insert({ status: 'ready' });
        }
      `,
    ),
    scanSource(
      helperFile,
      `
        export function assertPlan(fields) {
          validatePublishPlan(fields.schedule, fields.title, fields.description, null);
        }
      `,
    ),
  ];
  assert.deepEqual(findViolations(scans, []), []);
});

test('an allowlisted sink passes and a stale allowlist entry fails', () => {
  const file = 'apps/web/lib/publisher/store.ts';
  const sinkText = `
    export async function updateSlot(supabase, fields) {
      await supabase.from('scheduled_posts').update(fields);
    }
  `;
  const entry = {
    file,
    sink: 'scheduled-posts-update',
    kind: 'generic-store',
    reason: 'Generic publisher store write; callers validate the plan first.',
  };
  assert.deepEqual(findViolations([scanSource(file, sinkText)], [entry]), []);

  const validatedText = `
    export async function updateSlot(supabase, fields) {
      validatePublishPlan(fields.schedule, fields.title, fields.description, null);
      await supabase.from('scheduled_posts').update(fields);
    }
  `;
  const stale = findViolations([scanSource(file, validatedText)], [entry]);
  assert.equal(stale.length, 1);
  assert.match(stale[0].message, /delete its stale allowlist entry/);

  const missing = findViolations([], [entry]);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].file, ALLOWLIST_PATH);
  assert.match(missing[0].message, /names no sink/);
});

test('a sink before the validation call in the same function is a violation', () => {
  const text = `
    export async function create(supabase, fields) {
      await supabase.from('scheduled_posts').insert({ status: 'ready' });
      validateRequiredAccountFields(fields);
    }
  `;
  const violations = findViolations([scanSource(EXAMPLE_FILE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /runs before publish-required-field validation/);
});

test('an update through a variable holding a dangerous status is a sink', () => {
  const text = `
    export async function create(supabase, input) {
      const payload = { title: input.title, status: 'ready' };
      await supabase.from('scheduled_posts').update(payload);
    }
  `;
  const violations = findViolations([scanSource(EXAMPLE_FILE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /^scheduled-posts-update/);
});

test('a computed status variable resolving to a dangerous literal is a sink', () => {
  const text = `
    export async function create(supabase, input) {
      const nextStatus = 'publishing';
      await supabase.from('scheduled_posts').update({ status: nextStatus });
    }
  `;
  const violations = findViolations([scanSource(EXAMPLE_FILE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /^scheduled-posts-update/);
});

test('an update spreading a variable that holds a dangerous status is a sink', () => {
  const text = `
    export async function create(supabase, input) {
      const dangerous = { status: 'ready' };
      await supabase.from('scheduled_posts').update({ ...input, ...dangerous });
    }
  `;
  const violations = findViolations([scanSource(EXAMPLE_FILE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /^scheduled-posts-update/);
});

test('an update spreading an unknown payload inside an object is a sink', () => {
  const text = `
    export async function create(supabase, fields) {
      await supabase.from('scheduled_posts').update({ title: fields.title, ...fields });
    }
  `;
  const violations = findViolations([scanSource(EXAMPLE_FILE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /^scheduled-posts-update/);
});

test('an update spreading an unknown expression inside an object is a sink', () => {
  const text = `
    export async function create(supabase, fields) {
      await supabase.from('scheduled_posts').update({ ...fields.payload() });
    }
  `;
  const violations = findViolations([scanSource(EXAMPLE_FILE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /^scheduled-posts-update/);
});

test('an update spreading a known local safe object is not a sink', () => {
  const text = `
    export async function create(supabase, fields) {
      const safe = { title: fields.title, status: 'draft' };
      await supabase.from('scheduled_posts').update({ ...safe });
    }
  `;
  assert.deepEqual(findViolations([scanSource(EXAMPLE_FILE, text)], []), []);
});

test('a later dangerous assignment to a reused variable name is still a sink', () => {
  const text = `
    export async function first(supabase) {
      const payload = { title: 'a', status: 'draft' };
      await supabase.from('scheduled_posts').update(payload);
    }
    export async function second(supabase) {
      const payload = { title: 'b', status: 'ready' };
      await supabase.from('scheduled_posts').update(payload);
    }
  `;
  const scan = scanSource(EXAMPLE_FILE, text);
  assert.ok(scan.sinks.some((sink) => sink.kind === 'scheduled-posts-update' && sink.line > 5));
});

test('a status constant shadowed by a safe local does not inherit the dangerous module value', () => {
  const text = `
    const nextStatus = 'ready';
    export async function first(supabase) {
      const nextStatus = 'draft';
      await supabase.from('scheduled_posts').update({ status: nextStatus });
    }
    export async function second(supabase) {
      await supabase.from('scheduled_posts').update({ status: nextStatus });
    }
  `;
  const scan = scanSource(EXAMPLE_FILE, text);
  assert.deepEqual(
    scan.sinks.filter((sink) => sink.kind === 'scheduled-posts-update').map((sink) => sink.line),
    [8],
  );
});

test('a sink in a helper called before validation in the same file is out of order', () => {
  const text = `
    export async function writeSlot(supabase) {
      await supabase.from('scheduled_posts').insert({ status: 'pending' });
    }
    export async function handler(supabase, fields) {
      await writeSlot(supabase);
      validateRequiredAccountFields(fields);
    }
  `;
  const violations = findViolations([scanSource(EXAMPLE_FILE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /runs before publish-required-field validation in the same function/);
});

test('a sink in a helper called after validation in the same file is clean', () => {
  const text = `
    export async function writeSlot(supabase) {
      await supabase.from('scheduled_posts').insert({ status: 'pending' });
    }
    export async function handler(supabase, fields) {
      validateRequiredAccountFields(fields);
      await writeSlot(supabase);
    }
  `;
  assert.deepEqual(findViolations([scanSource(EXAMPLE_FILE, text)], []), []);
});

test('an update through a caller-supplied payload parameter is a sink', () => {
  const text = `
    export async function storeFields(supabase, payload) {
      await supabase.from('scheduled_posts').update(payload);
    }
  `;
  const scan = scanSource(EXAMPLE_FILE, text);
  assert.deepEqual(
    scan.sinks.map((sink) => sink.kind),
    ['scheduled-posts-update'],
  );
});

test('retry, held publish and status writes are sinks', () => {
  const text = `
    export async function retry(client) {
      await client.rpc('retry_failed_slot', {});
    }
    export async function approve(client, ctx, ledger) {
      await publishHeldMedia(ctx, ledger);
      await client.from('scheduled_posts').update({ status: 'publishing' });
    }
  `;
  const scan = scanSource('apps/web/app/api/example/route.ts', text);
  assert.deepEqual(
    scan.sinks.map((sink) => sink.kind),
    ['retry-failed-slot', 'publish-held-media', 'scheduled-posts-update'],
  );
  assert.equal(findViolations([scan], []).length, 3);
});

test('selectSources keeps production sources and skips tests and generated types', () => {
  assert.deepEqual(
    selectSources([
      'apps/web/app/api/a/route.ts',
      'apps/web/lib/pipeline-posts.ts',
      'apps/web/lib/__tests__/pipeline-posts.test.ts',
      'apps/web/app/api/a/__tests__/route.node.test.ts',
      'apps/web/lib/supabase/database.gen.ts',
      'apps/web/cypress/e2e/a.cy.ts',
      'apps/mcp/src/index.ts',
    ]),
    ['apps/web/app/api/a/route.ts', 'apps/web/lib/pipeline-posts.ts'],
  );
});

test('allowlist entries must carry a known sink and kind, a real reason and no extra keys', () => {
  const entry = {
    file: 'apps/web/lib/publisher/store.ts',
    sink: 'scheduled-posts-update',
    kind: 'generic-store',
    reason: 'Generic publisher store write; callers validate the plan first.',
  };
  assert.deepEqual(parseAllowlist([entry]), { entries: [entry], errors: [] });
  const cases = [
    [{ ...entry, sink: 'whatever' }, /sink must be one of/],
    [{ ...entry, kind: 'because' }, /kind must be one of/],
    [{ ...entry, reason: 'too short' }, /reason must explain/],
    [{ ...entry, file: 'apps/web/lib/__tests__/store.test.ts' }, /file must be a production source/],
    [{ ...entry, approvedBy: 'me' }, /exactly the keys/],
    ['store', /must be an object/],
  ];
  for (const [badEntry, pattern] of cases) {
    const { entries, errors } = parseAllowlist([badEntry]);
    assert.equal(entries.length, 0);
    assert.match(errors[0], pattern);
  }
  assert.match(parseAllowlist({}).errors[0], /must be a JSON array/);
  assert.match(parseAllowlist([entry, entry]).errors[0], /duplicates scheduled-posts-update/);
});

test('the repository passes with every exemption justified', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { sinks, violations } = run(root);
  assert.deepEqual(violations, []);
  assert.ok(sinks.length >= 10);
  const insertFiles = sinks.filter((sink) => sink.kind === 'scheduled-posts-insert').map((sink) => sink.file);
  assert.ok(insertFiles.includes('apps/web/app/api/media/publish-existing/route.ts'));
  assert.ok(insertFiles.includes('apps/web/app/api/media/publish-existing/asap-queue.ts'));
  assert.ok(insertFiles.includes('apps/web/app/api/videos/publish-by-id/direct-slot.ts'));
});
