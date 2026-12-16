import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { UNRESOLVED_CEILING, findViolations, run, selectSources } from './check.mjs';
import { scanSource } from './scan.mjs';

const ROUTE_FILE = 'apps/web/app/api/example/route.ts';

function violationsFor(source) {
  return findViolations([scanSource(ROUTE_FILE, source)]);
}

test('a 400 with code VALIDATION_FAILED but no field fails the validation-code rule', () => {
  const violations = violationsFor(`
    export async function POST(request) {
      const body = await request.json();
      return apiErrorResponse(400, 'title is required.', {
        route: 'POST /api/example',
        code: ERROR_CODES.VALIDATION_FAILED,
      });
    }
  `);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].file, ROUTE_FILE);
  assert.match(violations[0].message, /400 with code VALIDATION_FAILED but no field/);
});

test('a 409 with a string-literal VALIDATION_FAILED code but no field fails the validation-code rule', () => {
  const violations = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(409, 'plan is incomplete.', { route: 'POST /api/example', code: 'VALIDATION_FAILED' });
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /409 with code VALIDATION_FAILED but no field/);
});

test('a plain 400 without a field fails the status-400 rule', () => {
  const violations = violationsFor(`
    export async function POST(request) {
      const body = await request.json();
      return apiErrorResponse(400, 'Body must be valid JSON.', { route: 'POST /api/example' });
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /400 without naming a field/);
});

test('a 400 without options at all fails the status-400 rule', () => {
  const violations = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(400, 'Bad request.');
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /400 without naming a field/);
});

test('routeErrorResponse 400 sites are judged by their fourth argument', () => {
  const failing = violationsFor(`
    export async function POST(request) {
      return routeErrorResponse(400, 'token is required.', 'POST /api/example');
    }
  `);
  assert.equal(failing.length, 1);
  assert.match(failing[0].message, /routeErrorResponse returns 400 without naming a field/);

  const passing = violationsFor(`
    export async function POST(request) {
      return routeErrorResponse(400, 'token is required.', 'POST /api/example', { field: 'botToken' });
    }
  `);
  assert.deepEqual(passing, []);
});

test('a field given as a literal, shorthand, or inside extra satisfies both rules', () => {
  const literal = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(400, 'title is required.', {
        route: 'POST /api/example',
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'title',
      });
    }
  `);
  assert.deepEqual(literal, []);

  const shorthand = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(400, 'title is required.', {
        route: 'POST /api/example',
        code: ERROR_CODES.VALIDATION_FAILED,
        field,
      });
    }
  `);
  assert.deepEqual(shorthand, []);

  const extra = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(400, 'title is required.', {
        route: 'POST /api/example',
        code: 'VALIDATION_FAILED',
        extra: { field: 'title' },
      });
    }
  `);
  assert.deepEqual(extra, []);
});

test('non-validation 4xx statuses other than 400 pass without a field', () => {
  for (const status of [401, 403, 404, 409, 413, 422]) {
    const violations = violationsFor(`
      export async function POST(request) {
        return apiErrorResponse(${status}, 'Nope.', { route: 'POST /api/example' });
      }
    `);
    assert.deepEqual(violations, [], `status ${status}`);
  }
});

test('5xx responses pass without a field', () => {
  const violations = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(500, 'Failed.', { route: 'POST /api/example', cause: error });
    }
  `);
  assert.deepEqual(violations, []);
});

test('a spread without a trailing field fails the unresolved-options rule', () => {
  const violations = violationsFor(`
    export function exampleValidationError(error, route, options) {
      return apiErrorResponse(400, error, { route, code: ERROR_CODES.VALIDATION_FAILED, ...options });
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /options the gate cannot read/);
});

test('a field placed before a spread fails the unresolved-options rule', () => {
  const violations = violationsFor(`
    export function exampleValidationError(error, route, options) {
      return apiErrorResponse(400, error, { route, field: 'body', ...options });
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /options the gate cannot read/);
});

test('a field placed before a spread inside extra fails the unresolved-options rule', () => {
  const violations = violationsFor(`
    export function exampleValidationError(error, route, options) {
      return apiErrorResponse(400, error, { route, ...options, extra: { field: 'x', ...options } });
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /options the gate cannot read/);
});

test('a spread followed by an explicit field is judged and passes', () => {
  const violations = violationsFor(`
    export function exampleValidationError(error, route, options) {
      return apiErrorResponse(400, error, { route, ...options, field: 'body' });
    }
  `);
  assert.deepEqual(violations, []);
});

test('non-literal options at a literal 4xx status fail the unresolved-options rule', () => {
  const violations = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(400, 'Bad.', buildOptions(request));
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /options the gate cannot read/);
});

test('a dynamic status without a validation code is unresolved, not judged', () => {
  const source = `
    export async function POST(request) {
      return apiErrorResponse(statusFor(request), 'Bad.', { route: 'POST /api/example' });
    }
  `;
  assert.deepEqual(violationsFor(source), []);
  assert.equal(scanSource(ROUTE_FILE, source).unresolved, 1);
});

test('a validation code without a field fails even when the status is dynamic', () => {
  const violations = violationsFor(`
    export async function POST(request) {
      return apiErrorResponse(statusFor(request), 'Bad.', {
        route: 'POST /api/example',
        code: ERROR_CODES.VALIDATION_FAILED,
      });
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /a client-error status with code VALIDATION_FAILED but no field/);
});

test('a status held in a same-file constant is resolved and judged', () => {
  const violations = violationsFor(`
    const BAD_REQUEST = 400;
    export async function POST(request) {
      return apiErrorResponse(BAD_REQUEST, 'Bad.', { route: 'POST /api/example' });
    }
  `);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /returns 400 without naming a field/);
});

test('selectSources keeps production web sources only', () => {
  assert.deepEqual(
    selectSources([
      'apps/web/app/api/a/route.ts',
      'apps/web/lib/example.ts',
      'apps/web/lib/__tests__/example.test.ts',
      'apps/web/lib/supabase/database.gen.ts',
      'apps/mcp/src/index.ts',
    ]),
    ['apps/web/app/api/a/route.ts', 'apps/web/lib/example.ts'],
  );
});

test('the repository passes the api error quality gate', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { violations, unresolved } = run(root);
  assert.deepEqual(violations, []);
  assert.ok(unresolved <= UNRESOLVED_CEILING, `${unresolved} unresolved exceeds ceiling ${UNRESOLVED_CEILING}`);
});
