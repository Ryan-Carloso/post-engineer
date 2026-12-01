import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateQuarantineRegistry } from './check-quarantine.mjs';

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
