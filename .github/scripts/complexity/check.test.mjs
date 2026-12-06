import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildBaseline, compareBaseline, scoresFromResults, tightenBaseline } from './check.mjs';
import {
  BASELINE_PATH,
  COMPLEXITY_LIMIT,
  COMPLEXITY_RULE,
  MEASURE_ENV,
  complexityConfig,
  escapeGlob,
  readBaseline,
} from './eslint-complexity.mjs';

const ROOT = '/repo';
const plugin = { rules: {} };

function result(file, ...scores) {
  return {
    filePath: path.join(ROOT, file),
    messages: scores.map((score) => ({
      ruleId: COMPLEXITY_RULE,
      message: `Refactor this function to reduce its Cognitive Complexity from ${score} to the 0 allowed.`,
    })),
  };
}

test('scoresFromResults keeps the worst function per file, repo-relative', () => {
  const scores = scoresFromResults(
    [
      result('apps/web/lib/a.ts', 3, 40, 12),
      result('apps/mcp/src/b.ts', 7),
      { filePath: path.join(ROOT, 'apps/web/lib/c.ts'), messages: [{ ruleId: 'eqeqeq', message: 'x' }] },
    ],
    ROOT,
  );
  assert.deepEqual(scores, { 'apps/web/lib/a.ts': 40, 'apps/mcp/src/b.ts': 7 });
});

test('scoresFromResults fails loudly when the rule message format changes', () => {
  const bad = { filePath: path.join(ROOT, 'a.ts'), messages: [{ ruleId: COMPLEXITY_RULE, message: 'too complex' }] };
  assert.throws(() => scoresFromResults([bad], ROOT), /Unexpected sonarjs\/cognitive-complexity message/);
});

test('buildBaseline keeps only files above the limit, sorted', () => {
  assert.deepEqual(buildBaseline({ 'z.ts': 30, 'a.ts': 16, 'm.ts': 15 }, 15), { 'a.ts': 16, 'z.ts': 30 });
});

test('compareBaseline accepts unchanged scores and simple new code', () => {
  assert.deepEqual(compareBaseline({ 'old.ts': 30 }, { 'old.ts': 30, 'new.ts': 15 }, 15), []);
});

test('compareBaseline rejects a new file above the limit', () => {
  const [problem] = compareBaseline({}, { 'new.ts': 16 }, 15);
  assert.match(problem, /^new\.ts: a function has cognitive complexity 16, above the 15 limit/);
});

test('compareBaseline rejects a grandfathered file that got more complex', () => {
  const [problem] = compareBaseline({ 'old.ts': 30 }, { 'old.ts': 31 }, 15);
  assert.match(problem, /grew from 30 to 31/);
});

test('compareBaseline demands the baseline tighten after a refactor', () => {
  assert.match(compareBaseline({ 'old.ts': 30 }, { 'old.ts': 20 }, 15)[0], /Lower its baseline entry to 20/);
  assert.match(compareBaseline({ 'old.ts': 30 }, { 'old.ts': 15 }, 15)[0], /Remove it from the baseline/);
  assert.match(compareBaseline({ 'gone.ts': 30 }, {}, 15)[0], /Remove it from the baseline/);
});

test('tightenBaseline only lowers or drops entries, never adds or raises', () => {
  const baseline = { 'a.ts': 30, 'b.ts': 20, 'c.ts': 40 };
  const scores = { 'a.ts': 25, 'b.ts': 14, 'c.ts': 50, 'new.ts': 99 };
  assert.deepEqual(tightenBaseline(baseline, scores, 15), { 'a.ts': 25, 'c.ts': 40 });
});

test('complexityConfig enforces the default limit and per-file grandfathered limits for its app only', () => {
  const baseline = { 'apps/web/lib/old.ts': 42, 'apps/mcp/src/other.ts': 20 };
  const [main, ...overrides] = complexityConfig({
    plugin,
    app: 'web',
    files: ['**/*.ts'],
    ignores: ['lib/contracts/**'],
    baseline,
    env: {},
  });
  assert.deepEqual(main, {
    files: ['**/*.ts'],
    ignores: ['lib/contracts/**'],
    plugins: { sonarjs: plugin },
    rules: { [COMPLEXITY_RULE]: ['error', COMPLEXITY_LIMIT] },
  });
  assert.deepEqual(overrides, [
    { files: ['lib/old.ts'], ignores: ['lib/contracts/**'], rules: { [COMPLEXITY_RULE]: ['error', 42] } },
  ]);
});

test('complexityConfig reports every function when measuring', () => {
  const blocks = complexityConfig({
    plugin,
    app: 'web',
    files: ['**/*.ts'],
    baseline: { 'apps/web/lib/old.ts': 42 },
    env: { [MEASURE_ENV]: '1' },
  });
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0].rules, { [COMPLEXITY_RULE]: ['error', 0] });
});

test('the committed baseline is sorted, above the limit and points at app sources', () => {
  const baseline = readBaseline(BASELINE_PATH);
  const files = Object.keys(baseline);
  assert.deepEqual(files, [...files].sort((a, b) => a.localeCompare(b)));
  for (const [file, limit] of Object.entries(baseline)) {
    assert.match(file, /^apps\/(web|mcp)\//);
    assert.ok(Number.isInteger(limit) && limit > COMPLEXITY_LIMIT, `${file}: ${limit}`);
  }
});

test('escapeGlob makes Next.js route paths match literally', () => {
  assert.equal(escapeGlob('app/(main)/posts/[id]/page.tsx'), 'app/\\(main\\)/posts/\\[id\\]/page.tsx');
  const [, override] = complexityConfig({
    plugin,
    app: 'web',
    files: ['**/*.ts'],
    baseline: { 'apps/web/app/api/[id]/route.ts': 20 },
    env: {},
  });
  assert.deepEqual(override.files, ['app/api/\\[id\\]/route.ts']);
});
