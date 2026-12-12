import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { EXPECTATIONS_PATH, MISSING_MESSAGE, checkSchema, describeDrift, missingColumns, parseExpectations, psqlFailureMessage } from './check.mjs';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const expectationsText = readFileSync(join(root, EXPECTATIONS_PATH), 'utf8');

describe('parseExpectations', () => {
  it('reads every table and column the generated file lists', () => {
    const expected = parseExpectations(expectationsText);
    assert.ok('scheduled_posts' in expected);
    assert.ok(expected.scheduled_posts.includes('dispatch_set_at'));
    assert.deepEqual(expected.oauth_states, ['code_verifier']);
  });

  it('refuses a file it cannot read, instead of checking nothing', () => {
    assert.throws(() => parseExpectations('export const REQUIRED_COLUMNS = {};\n'), /no REQUIRED_COLUMNS/);
  });
});

describe('psqlFailureMessage', () => {
  it('reports the first line of psql stderr', () => {
    const message = psqlFailureMessage({ stderr: 'psql: error: could not translate host name "db.x"\nDETAIL: second line', code: 'ERR' });
    assert.equal(message, '[schema-drift] psql failed: psql: error: could not translate host name "db.x"');
  });

  it('never repeats the connection details execFileSync put in the error message', () => {
    const error = {
      stderr: '',
      code: 'ETIMEDOUT',
      message: 'Command failed: psql postgresql://postgres:hunter2@db.x:5432/postgres -v ON_ERROR_STOP=1',
    };
    const message = psqlFailureMessage(error);
    assert.ok(!message.includes('hunter2'));
    assert.ok(!message.includes('postgresql://'));
    assert.equal(message, '[schema-drift] psql failed: ETIMEDOUT');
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
