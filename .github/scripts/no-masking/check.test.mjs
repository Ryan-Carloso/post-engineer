import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { countMasking, findViolations, parseBaseline, run, selectSources } from './check.mjs';

test('countMasking counts each nullish fallback pattern', () => {
  const text = `
    const a = value ?? '';
    const b = other ?? "";
    const c = items ?? [];
    const d = spaced??'';
    const e = real ?? 'fallback';
    const f = present ?? [1, 2];
  `;
  assert.deepEqual(countMasking(text), {
    nullishEmptySingle: 2,
    nullishEmptyDouble: 1,
    nullishEmptyArray: 1,
    emptyCatch: 0,
    orEmptySingle: 0,
    orEmptyDouble: 0,
    orEmptyArray: 0,
    emptyCatchCallback: 0,
    total: 4,
  });
});

test('countMasking detects empty catch blocks with and without a binding', () => {
  const text = `
    try { await work(); } catch {}
    try { await work(); } catch (error) {}
    try { await work(); } catch (error) { report(error); }
    try { await work(); } catch { recover(); }
  `;
  const counts = countMasking(text);
  assert.equal(counts.emptyCatch, 2);
  assert.equal(counts.total, 2);
});

test('countMasking counts or-empty synonyms and empty catch callbacks', () => {
  const text = `
    const a = value || '';
    const b = other || "";
    const c = items || [];
    promise.catch(() => {});
    const d = value || 'fallback';
    promise.catch(() => recover());
  `;
  const counts = countMasking(text);
  assert.equal(counts.orEmptySingle, 1);
  assert.equal(counts.orEmptyDouble, 1);
  assert.equal(counts.orEmptyArray, 1);
  assert.equal(counts.emptyCatchCallback, 1);
  assert.equal(counts.total, 4);
});

test('countMasking returns zeroes for clean text and is repeatable', () => {
  const text = `const a = value ?? 'fallback';`;
  const expected = {
    nullishEmptySingle: 0,
    nullishEmptyDouble: 0,
    nullishEmptyArray: 0,
    emptyCatch: 0,
    orEmptySingle: 0,
    orEmptyDouble: 0,
    orEmptyArray: 0,
    emptyCatchCallback: 0,
    total: 0,
  };
  assert.deepEqual(countMasking(text), expected);
  assert.deepEqual(countMasking(text), expected);
});

test('the ratchet fails when the count grows above baseline', () => {
  const violations = findViolations(5, 3);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /exceeds baseline 3/);
  assert.match(violations[0].message, /remove the new/);
});

test('the ratchet fails when the count drops below baseline', () => {
  const violations = findViolations(2, 3);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /below baseline 3/);
  assert.match(violations[0].message, /lower "total"/);
});

test('equal counts pass and counts objects are accepted', () => {
  assert.deepEqual(findViolations(3, 3), []);
  assert.deepEqual(findViolations({ total: 3 }, { total: 3 }), []);
  assert.equal(findViolations({ nullishEmptySingle: 4, total: 4 }, 3).length, 1);
  assert.equal(findViolations({ nullishEmptySingle: 2 }, { total: 3 }).length, 1);
});

test('parseBaseline requires a non-negative integer total and known pattern keys', () => {
  const parsed = parseBaseline({ total: 7 });
  assert.equal(parsed.total, 7);
  assert.deepEqual(parsed.errors, []);
  assert.match(parseBaseline({}).errors[0], /non-negative integer/);
  assert.match(parseBaseline({ total: 7, extra: 1 }).errors[0], /unknown baseline key/);
  assert.match(parseBaseline({ total: -1 }).errors[0], /non-negative integer/);
  assert.match(parseBaseline({ total: 1.5 }).errors[0], /non-negative integer/);
  assert.match(parseBaseline({ total: '7' }).errors[0], /non-negative integer/);
  assert.match(parseBaseline({ total: 7, orEmptySingle: -1 }).errors[0], /orEmptySingle.*non-negative integer/);
  assert.match(parseBaseline([]).errors[0], /must be an object/);
});

test('the ratchet fails when a single pattern grows above its per-pattern baseline', () => {
  const violations = findViolations(
    { nullishEmptySingle: 2, total: 2 },
    { nullishEmptySingle: 1, total: 2 },
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /pattern nullishEmptySingle count 2 exceeds baseline 1/);
});

test('countMasking counts comment-only empty catch blocks', () => {
  const text = `
    try { await work(); } catch { /* noop */ }
    try { await work(); } catch (error) { /* log later */ }
    try { await work(); } catch { /* fallback */ recover(); }
  `;
  const counts = countMasking(text);
  assert.equal(counts.emptyCatch, 2);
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
    [
      'apps/web/app/api/a/route.ts',
      'apps/web/lib/pipeline-posts.ts',
      'apps/mcp/src/index.ts',
    ],
  );
});

test('the ratchet fails when a single pattern drops below its per-pattern baseline', () => {
  const violations = findViolations(
    { nullishEmptySingle: 0, total: 0 },
    { nullishEmptySingle: 1, total: 1 },
  );
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /pattern nullishEmptySingle count 0 is below baseline 1/);
  assert.match(violations[0].message, /lower "nullishEmptySingle"/);
});

test('the repository count matches the baseline', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { counts, baseline, violations } = run(root);
  assert.deepEqual(violations, []);
  assert.equal(counts.total, baseline);
});
