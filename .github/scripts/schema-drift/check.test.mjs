import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { COLUMNS_SQL, EXPECTATIONS_PATH, MISSING_MESSAGE, checkSchema, describeDrift, managementApiColumns, missingColumns, parseColumnRows, parseExpectations } from './check.mjs';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const expectationsText = readFileSync(join(root, EXPECTATIONS_PATH), 'utf8');

describe('parseExpectations', () => {
  it('reads every table and column the generated file lists', () => {
    const expected = parseExpectations(expectationsText);
    assert.ok('scheduled_posts' in expected);
    assert.ok(expected.scheduled_posts.includes('dispatch_set_at'));
    assert.deepEqual(expected.oauth_states, ['code_verifier', 'encrypted_context', 'pending_blogs', 'pending_tokens']);
  });

  it('refuses a file it cannot read, instead of checking nothing', () => {
    assert.throws(() => parseExpectations('export const REQUIRED_COLUMNS = {};\n'), /no REQUIRED_COLUMNS/);
  });
});

describe('managementApiColumns', () => {
  const accessToken = 'sbp_test_token_value';

  function fetchReturning(status, payload) {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { ok: status >= 200 && status < 300, status, text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)) };
    };
    return { calls, fetchImpl };
  }

  it('runs the columns query through the read-only Management API endpoint', async () => {
    const { calls, fetchImpl } = fetchReturning(201, [{ entry: 'scheduled_posts.id' }, { entry: 'oauth_states.code_verifier' }]);
    const columns = await managementApiColumns({ projectRef: 'projectref', accessToken, fetchImpl });
    assert.deepEqual(columns, ['scheduled_posts.id', 'oauth_states.code_verifier']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.supabase.com/v1/projects/projectref/database/query/read-only');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${accessToken}`);
    assert.deepEqual(JSON.parse(calls[0].init.body), { query: COLUMNS_SQL });
    assert.ok(calls[0].init.signal instanceof AbortSignal);
  });

  it('keeps the query schema-qualified, as the read-only endpoint requires', () => {
    assert.match(COLUMNS_SQL, /from information_schema\.columns/);
    assert.match(COLUMNS_SQL, /as entry/);
  });

  it('fails fast on an HTTP error instead of passing the drift check', async () => {
    const { fetchImpl } = fetchReturning(403, '{"message":"forbidden"}');
    await assert.rejects(managementApiColumns({ projectRef: 'projectref', accessToken, fetchImpl }), /\[schema-drift\] Management API query failed: HTTP 403/);
  });

  it('never repeats the access token in a failure message', async () => {
    const { fetchImpl } = fetchReturning(401, `{"message":"bad token ${accessToken}"}`);
    const error = await managementApiColumns({ projectRef: 'projectref', accessToken, fetchImpl }).catch((caught) => caught);
    assert.ok(error instanceof Error);
    assert.ok(!error.message.includes(accessToken));
  });

  it('never prints a token prefix when the token straddles the detail cutoff', async () => {
    const prefix = 'x'.repeat(190);
    const { fetchImpl } = fetchReturning(401, `${prefix} ${accessToken} tail`);
    const error = await managementApiColumns({ projectRef: 'projectref', accessToken, fetchImpl }).catch((caught) => caught);
    assert.ok(error instanceof Error);
    assert.ok(!error.message.includes(accessToken.slice(0, 8)));
  });

  it('fails fast when the request itself fails', async () => {
    const fetchImpl = async () => {
      throw new Error('fetch failed');
    };
    await assert.rejects(managementApiColumns({ projectRef: 'projectref', accessToken, fetchImpl }), /\[schema-drift\] Management API query failed: fetch failed/);
  });

  it('fails fast on a response body that is not JSON', async () => {
    const { fetchImpl } = fetchReturning(201, '<html>proxy error</html>');
    await assert.rejects(managementApiColumns({ projectRef: 'projectref', accessToken, fetchImpl }), /not valid JSON/);
  });
});

describe('parseColumnRows', () => {
  it('reads the entry of every row', () => {
    assert.deepEqual(parseColumnRows([{ entry: 'a.b' }, { entry: 'c.d' }]), ['a.b', 'c.d']);
    assert.deepEqual(parseColumnRows([]), []);
  });

  it('refuses a payload it cannot read, instead of checking nothing', () => {
    assert.throws(() => parseColumnRows({ entry: 'a.b' }), /unexpected Management API response/);
    assert.throws(() => parseColumnRows([{ column: 'a.b' }]), /unexpected Management API response/);
    assert.throws(() => parseColumnRows([{ entry: 42 }]), /unexpected Management API response/);
    assert.throws(() => parseColumnRows([null]), /unexpected Management API response/);
  });
});

describe('missingColumns', () => {
  const expected = { scheduled_posts: ['id', 'dispatch_set_at'], oauth_states: ['code_verifier'] };

  it('reports nothing when the database has every column', () => {
    const present = new Set(['scheduled_posts.id', 'scheduled_posts.dispatch_set_at', 'oauth_states.code_verifier']);
    assert.deepEqual(missingColumns(expected, present), {});
  });

  it('names one missing column and every column of a missing table', () => {
    const present = new Set(['scheduled_posts.id', 'oauth_states.code_verifier']);
    assert.deepEqual(missingColumns(expected, present), { scheduled_posts: ['dispatch_set_at'] });
    assert.deepEqual(missingColumns(expected, new Set(['scheduled_posts.id', 'scheduled_posts.dispatch_set_at'])), {
      oauth_states: ['code_verifier'],
    });
  });
});

describe('checkSchema', () => {
  it('passes for a fully migrated database', () => {
    const expected = parseExpectations(expectationsText);
    const columns = Object.entries(expected).flatMap(([table, names]) => names.map((name) => `${table}.${name}`));
    assert.deepEqual(checkSchema({ expectationsText, columns }), {});
  });

  it('names the drifted columns for a database one migration behind', () => {
    const expected = parseExpectations(expectationsText);
    const columns = Object.entries(expected)
      .flatMap(([table, names]) => names.map((name) => `${table}.${name}`))
      .filter((column) => column !== 'scheduled_posts.dispatch_set_at' && column !== 'user_profiles.activity_hook_at');
    const missing = checkSchema({ expectationsText, columns });
    assert.deepEqual(missing, {
      scheduled_posts: ['dispatch_set_at'],
      user_profiles: ['activity_hook_at'],
    });
    assert.equal(
      describeDrift(missing),
      'scheduled_posts.dispatch_set_at, user_profiles.activity_hook_at',
    );
  });
});

describe('report wording', () => {
  it('tells the reader what to do, as the app log line does', () => {
    assert.match(MISSING_MESSAGE, /apply the pending supabase migrations/);
  });
});
