import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTypedAllowlist } from './allowlist.mjs';

const CONFIG = {
  path: 'allowlist.json',
  keys: 'file,kind,reason',
  keyLabel: 'file, kind, reason',
  validateEntry: (entry, at) =>
    typeof entry.file === 'string' ? null : `${at}.file must be a string`,
  identity: (entry) => entry.file,
  duplicateLabel: (entry) => entry.file,
};

test('accepts a valid entry', () => {
  const entry = { file: 'a.ts', kind: 'x', reason: 'because it is safe here' };
  assert.deepEqual(parseTypedAllowlist([entry], CONFIG), { entries: [entry], errors: [] });
});

test('rejects non-array, non-object, wrong keys, invalid and duplicate entries', () => {
  assert.match(parseTypedAllowlist({}, CONFIG).errors[0], /must be a JSON array/);
  assert.match(parseTypedAllowlist(['x'], CONFIG).errors[0], /must be an object/);
  assert.match(parseTypedAllowlist([{ file: 'a.ts' }], CONFIG).errors[0], /must have exactly the keys/);
  assert.match(
    parseTypedAllowlist([{ file: 1, kind: 'x', reason: 'r' }], CONFIG).errors[0],
    /\.file must be a string/,
  );
  const entry = { file: 'a.ts', kind: 'x', reason: 'because it is safe here' };
  assert.match(parseTypedAllowlist([entry, entry], CONFIG).errors[0], /duplicates a\.ts/);
});
