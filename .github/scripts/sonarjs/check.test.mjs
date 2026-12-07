import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildComplexityBaseline,
  buildRulesBaseline,
  compareComplexityBaseline,
  compareRulesBaseline,
  measurementsFromResults,
  tightenComplexityBaseline,
  tightenRulesBaseline,
} from './check.mjs';
import {
  COMPLEXITY_BASELINE_PATH,
  COMPLEXITY_LIMIT,
  COMPLEXITY_RULE,
  MEASURE_ENV,
  RULES_BASELINE_PATH,
  RULES_OFF,
  TEST_RULES_OFF,
  enabledRules,
  escapeGlob,
  readJson,
  sonarjsConfig,
} from './eslint-sonarjs.mjs';

const ROOT = '/repo';
const plugin = {
  rules: {},
  configs: {
    recommended: {
      rules: {
        'sonarjs/no-dead-store': 'error',
        'sonarjs/no-nested-functions': ['error', { threshold: 5 }],
        'sonarjs/no-duplicate-string': 'off',
        'sonarjs/void-use': 'error',
        [COMPLEXITY_RULE]: 'error',
      },
    },
  },
};

function complexity(score) {
  return {
    ruleId: COMPLEXITY_RULE,
    message: `Refactor this function to reduce its Cognitive Complexity from ${score} to the 0 allowed.`,
  };
}

function finding(ruleId) {
  return { ruleId, message: 'x' };
}

function result(file, ...messages) {
  return { filePath: path.join(ROOT, file), messages };
}

test('measurementsFromResults splits complexity scores from per-rule counts', () => {
  const measured = measurementsFromResults(
    [
      result('apps/web/lib/a.ts', complexity(3), complexity(40), finding('sonarjs/no-dead-store'), finding('sonarjs/no-dead-store')),
      result('apps/mcp/src/b.ts', complexity(7), finding('eqeqeq'), finding('sonarjs/slow-regex')),
      result('apps/web/lib/c.ts'),
    ],
    ROOT,
  );
  assert.deepEqual(measured.scores, { 'apps/web/lib/a.ts': 40, 'apps/mcp/src/b.ts': 7 });
  assert.deepEqual(measured.counts, {
    'apps/web/lib/a.ts': { 'sonarjs/no-dead-store': 2 },
    'apps/mcp/src/b.ts': { 'sonarjs/slow-regex': 1 },
  });
});

test('measurementsFromResults fails loudly when the complexity message format changes', () => {
  const bad = result('a.ts', { ruleId: COMPLEXITY_RULE, message: 'too complex' });
  assert.throws(() => measurementsFromResults([bad], ROOT), /Unexpected sonarjs\/cognitive-complexity message/);
});

test('complexity baseline keeps only files above the limit, sorted', () => {
  assert.deepEqual(buildComplexityBaseline({ 'z.ts': 30, 'a.ts': 16, 'm.ts': 15 }, 15), { 'a.ts': 16, 'z.ts': 30 });
});

test('complexity ratchet: unchanged passes, new or grown fails, improvement must be recorded', () => {
  assert.deepEqual(compareComplexityBaseline({ 'old.ts': 30 }, { 'old.ts': 30, 'new.ts': 15 }, 15), []);
  assert.match(compareComplexityBaseline({}, { 'new.ts': 16 }, 15)[0], /cognitive complexity 16, above the 15 limit/);
  assert.match(compareComplexityBaseline({ 'old.ts': 30 }, { 'old.ts': 31 }, 15)[0], /grew from 30 to 31/);
  assert.match(compareComplexityBaseline({ 'old.ts': 30 }, { 'old.ts': 20 }, 15)[0], /Lower its complexity-baseline.json entry to 20/);
  assert.match(compareComplexityBaseline({ 'old.ts': 30 }, { 'old.ts': 15 }, 15)[0], /Remove it/);
  assert.match(compareComplexityBaseline({ 'gone.ts': 30 }, {}, 15)[0], /Remove it/);
});

test('tightenComplexityBaseline only lowers or drops entries', () => {
  const tightened = tightenComplexityBaseline({ 'a.ts': 30, 'b.ts': 20, 'c.ts': 40 }, { 'a.ts': 25, 'b.ts': 14, 'c.ts': 50, 'new.ts': 99 }, 15);
  assert.deepEqual(tightened, { 'a.ts': 25, 'c.ts': 40 });
});

test('buildRulesBaseline sorts files and rules and drops empty entries', () => {
  const built = buildRulesBaseline({ 'b.ts': { 'sonarjs/z': 1, 'sonarjs/a': 2 }, 'a.ts': { 'sonarjs/x': 0 } });
  assert.deepEqual(built, { 'b.ts': { 'sonarjs/a': 2, 'sonarjs/z': 1 } });
  assert.deepEqual(Object.keys(built['b.ts']), ['sonarjs/a', 'sonarjs/z']);
});

test('rules ratchet: unchanged passes', () => {
  const baseline = { 'a.ts': { 'sonarjs/slow-regex': 2 } };
  assert.deepEqual(compareRulesBaseline(baseline, { 'a.ts': { 'sonarjs/slow-regex': 2 } }), []);
});

test('rules ratchet: a new rule in a grandfathered file and a new file both fail', () => {
  const baseline = { 'a.ts': { 'sonarjs/slow-regex': 2 } };
  const problems = compareRulesBaseline(baseline, {
    'a.ts': { 'sonarjs/slow-regex': 2, 'sonarjs/no-dead-store': 1 },
    'b.ts': { 'sonarjs/slow-regex': 1 },
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^a\.ts: 1 new sonarjs\/no-dead-store finding/);
  assert.match(problems[1], /^b\.ts: 1 new sonarjs\/slow-regex finding/);
});

test('rules ratchet: growth fails and fixes must be recorded', () => {
  const baseline = { 'a.ts': { 'sonarjs/slow-regex': 2 } };
  assert.match(compareRulesBaseline(baseline, { 'a.ts': { 'sonarjs/slow-regex': 3 } })[0], /grew from 2 to 3/);
  assert.match(compareRulesBaseline(baseline, { 'a.ts': { 'sonarjs/slow-regex': 1 } })[0], /Lower its rules-baseline.json entry to 1/);
  assert.match(compareRulesBaseline(baseline, {})[0], /is fixed. Remove it/);
});

test('tightenRulesBaseline only lowers or drops entries, never adds', () => {
  const baseline = { 'a.ts': { 'sonarjs/x': 3, 'sonarjs/y': 1 }, 'b.ts': { 'sonarjs/x': 1 } };
  const counts = { 'a.ts': { 'sonarjs/x': 5, 'sonarjs/y': 0, 'sonarjs/new': 4 }, 'b.ts': {}, 'c.ts': { 'sonarjs/x': 9 } };
  assert.deepEqual(tightenRulesBaseline(baseline, counts), { 'a.ts': { 'sonarjs/x': 3 } });
});

test('enabledRules takes the recommended set minus disabled and documented-off rules', () => {
  const rules = enabledRules(plugin);
  assert.deepEqual(Object.keys(rules).sort(), ['sonarjs/cognitive-complexity', 'sonarjs/no-dead-store', 'sonarjs/no-nested-functions']);
  assert.deepEqual(rules['sonarjs/no-nested-functions'], ['error', { threshold: 5 }]);
});

test('every disabled rule states why', () => {
  for (const [rule, reason] of Object.entries({ ...RULES_OFF, ...TEST_RULES_OFF })) {
    assert.match(rule, /^sonarjs\//);
    assert.ok(reason.length > 20, rule);
  }
});

test('sonarjsConfig enforces rules, relaxes tests and grandfathers baselines for its app only', () => {
  const blocks = sonarjsConfig({
    plugin,
    app: 'web',
    files: ['**/*.ts'],
    testFiles: ['**/__tests__/**'],
    ignores: ['lib/contracts/**'],
    complexityBaseline: { 'apps/web/app/(main)/page.tsx': 42, 'apps/mcp/src/x.ts': 20 },
    rulesBaseline: { 'apps/web/lib/[id]/a.ts': { 'sonarjs/no-dead-store': 2 }, 'apps/mcp/src/y.ts': { 'sonarjs/x': 1 } },
    env: {},
  });
  const [main, tests, complexityOverride, rulesOverride, ...rest] = blocks;
  assert.deepEqual(rest, []);
  assert.deepEqual(main.files, ['**/*.ts']);
  assert.deepEqual(main.ignores, ['lib/contracts/**']);
  assert.equal(main.plugins.sonarjs, plugin);
  assert.equal(main.rules['sonarjs/no-dead-store'], 'error');
  assert.equal(main.rules['sonarjs/void-use'], 'off');
  assert.deepEqual(main.rules[COMPLEXITY_RULE], ['error', COMPLEXITY_LIMIT]);
  assert.deepEqual(tests, { files: ['**/__tests__/**'], ignores: ['lib/contracts/**'], rules: { 'sonarjs/no-nested-functions': 'off' } });
  assert.deepEqual(complexityOverride, {
    files: ['app/\\(main\\)/page.tsx'],
    ignores: ['lib/contracts/**'],
    rules: { [COMPLEXITY_RULE]: ['error', 42] },
  });
  assert.deepEqual(rulesOverride, {
    files: ['lib/\\[id\\]/a.ts'],
    ignores: ['lib/contracts/**'],
    rules: { 'sonarjs/no-dead-store': 'off' },
  });
});

test('sonarjsConfig reports every finding when measuring', () => {
  const blocks = sonarjsConfig({
    plugin,
    app: 'web',
    files: ['**/*.ts'],
    testFiles: ['**/__tests__/**'],
    complexityBaseline: { 'apps/web/lib/old.ts': 42 },
    rulesBaseline: { 'apps/web/lib/old.ts': { 'sonarjs/no-dead-store': 1 } },
    env: { [MEASURE_ENV]: '1' },
  });
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0].rules[COMPLEXITY_RULE], ['error', 0]);
  assert.equal(blocks[0].rules['sonarjs/no-dead-store'], 'error');
});

test('escapeGlob makes Next.js route paths match literally', () => {
  assert.equal(escapeGlob('app/(main)/posts/[id]/page.tsx'), 'app/\\(main\\)/posts/\\[id\\]/page.tsx');
  assert.equal(escapeGlob('lib/a\\b.ts'), 'lib/a\\\\b.ts');
});

test('the committed baselines are sorted and point at app sources', () => {
  const complexityBaseline = readJson(COMPLEXITY_BASELINE_PATH);
  const files = Object.keys(complexityBaseline);
  assert.deepEqual(files, [...files].sort((a, b) => a.localeCompare(b)));
  for (const [file, limit] of Object.entries(complexityBaseline)) {
    assert.match(file, /^apps\/(web|mcp)\//);
    assert.ok(Number.isInteger(limit) && limit > COMPLEXITY_LIMIT, `${file}: ${limit}`);
  }
  const rulesBaseline = readJson(RULES_BASELINE_PATH);
  assert.deepEqual(rulesBaseline, buildRulesBaseline(rulesBaseline));
  for (const [file, rules] of Object.entries(rulesBaseline)) {
    assert.match(file, /^apps\/(web|mcp)\//);
    for (const [rule, count] of Object.entries(rules)) {
      assert.match(rule, /^sonarjs\//);
      assert.notEqual(rule, COMPLEXITY_RULE);
      assert.ok(!(rule in RULES_OFF), `${file}: ${rule} is disabled and cannot be grandfathered`);
      assert.ok(Number.isInteger(count) && count > 0, `${file}: ${rule}`);
    }
  }
});
