import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { loadRegistry, validateQuarantineRegistry } from './check-quarantine.mjs';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const VALID_ENTRY = {
  id: 'login-timeout',
  test: 'logs in with a slow provider',
  file: '.github/scripts/ci-policy/check-quarantine.test.mjs',
  owner: '@maintainer',
  issue: 'https://github.com/example/project/issues/42',
  quarantined_on: '2026-01-01',
  expires_on: '2026-01-15',
};

function validate(entries, today = new Date('2026-01-07T12:00:00Z')) {
  return validateQuarantineRegistry({ entries }, { today, repositoryRoot: REPOSITORY_ROOT });
}

describe('validateQuarantineRegistry', () => {
  it('accepts a quarantine with an owner, issue, existing test file, and 14-day deadline', () => {
    assert.deepEqual(validate([VALID_ENTRY]), []);
  });

  it('rejects expired quarantine entries', () => {
    const errors = validate([VALID_ENTRY], new Date('2026-01-16T00:00:00Z'));
    assert.ok(errors.some((error) => error.includes('quarantine expired')));
  });

  it('rejects quarantine dates in the future', () => {
    const errors = validate([{ ...VALID_ENTRY, quarantined_on: '2026-01-08', expires_on: '2026-01-20' }]);
    assert.ok(errors.some((error) => error.includes('cannot be in the future')));
  });

  it('rejects missing accountability and invalid paths', () => {
    const errors = validate([{ ...VALID_ENTRY, owner: '', issue: 'https://example.com/42', file: '../outside.test.ts' }]);
    assert.ok(errors.some((error) => error.includes('owner must')));
    assert.ok(errors.some((error) => error.includes('issue must')));
    assert.ok(errors.some((error) => error.includes('repository-relative path')));
  });

  it('rejects deadlines longer than 14 days and duplicate entries', () => {
    const extended = { ...VALID_ENTRY, expires_on: '2026-01-20' };
    const errors = validate([extended, extended]);
    assert.ok(errors.some((error) => error.includes('no more than 14 days')));
    assert.ok(errors.some((error) => error.includes('id is duplicated')));
  });

  it('rejects malformed registry structures', () => {
    assert.deepEqual(validateQuarantineRegistry(null, { today: new Date(), repositoryRoot: REPOSITORY_ROOT }), [
      'registry must contain an entries array',
    ]);
  });
});

describe('quarantine deadlines', () => {
  it('still accepts an entry on its expiry day and rejects it the day after', () => {
    assert.deepEqual(validate([VALID_ENTRY], new Date('2026-01-15T23:59:59Z')), []);
    const errors = validate([VALID_ENTRY], new Date('2026-01-16T00:00:00Z'));
    assert.deepEqual(errors, ['login-timeout: quarantine expired on 2026-01-15; fix the test or remove its quarantine']);
  });

  it('accepts exactly 14 days and rejects 15', () => {
    assert.deepEqual(validate([{ ...VALID_ENTRY, expires_on: '2026-01-15' }]), []);
    const errors = validate([{ ...VALID_ENTRY, expires_on: '2026-01-16' }]);
    assert.deepEqual(errors, ['login-timeout: quarantine may last no more than 14 days']);
  });

  it('rejects an expiry on or before the quarantine date', () => {
    for (const expires_on of ['2026-01-01', '2025-12-31']) {
      const errors = validate([{ ...VALID_ENTRY, expires_on }]);
      assert.ok(errors.some((error) => error.includes('expires_on must be after quarantined_on')), expires_on);
    }
  });

  it('rejects impossible calendar dates and wrong formats', () => {
    const errors = validate([{ ...VALID_ENTRY, quarantined_on: '2026-02-30', expires_on: '01/15/2026' }]);
    assert.ok(errors.some((error) => error.includes('quarantined_on is not a valid calendar date')));
    assert.ok(errors.some((error) => error.includes('expires_on must use YYYY-MM-DD')));
  });

  it('rejects a quarantined file that does not exist', () => {
    const errors = validate([{ ...VALID_ENTRY, file: 'apps/web/does-not-exist.test.ts' }]);
    assert.ok(errors.some((error) => error.includes('file does not exist')));
  });

  it('judges a deadline by the UTC calendar date', () => {
    assert.deepEqual(validate([VALID_ENTRY], new Date('2026-01-16T01:00:00+05:00')), []);
  });
});

describe('loadRegistry', () => {
  it('reads the committed registry', () => {
    const registry = loadRegistry(path.join(REPOSITORY_ROOT, '.github/ci/flake-quarantine.json'));
    assert.deepEqual(validateQuarantineRegistry(registry, { today: new Date(), repositoryRoot: REPOSITORY_ROOT }), []);
  });

  it('names the file when it is missing or is not JSON', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'quarantine-'));
    const broken = path.join(dir, 'broken.json');
    writeFileSync(broken, '{ nope');

    assert.throws(() => loadRegistry(path.join(dir, 'missing.json')), /cannot read .*missing\.json/);
    assert.throws(() => loadRegistry(broken), /broken\.json is not valid JSON/);
  });
});
