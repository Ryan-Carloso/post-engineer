import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { selectChangedPairs, selectScreenshotArtifact } from './comment.mjs';

const entry = (path, bytes, sha256) => ({ path, bytes, sha256 });

describe('selectScreenshotArtifact', () => {
  it('matches the screenshots of a pull request run even though the artifact carries the merge commit', () => {
    const picked = selectScreenshotArtifact([
      { id: 1, name: 'coverage-vitest', expired: false, created_at: '2026-12-08T16:00:00Z' },
      { id: 2, name: 'cypress-ui-screenshots-acf9274b3596f59a12c781585db2251ccfe1e8a1', expired: false, created_at: '2026-12-08T16:10:00Z' },
    ]);
    assert.equal(picked?.id, 2);
  });

  it('returns null when the run has no screenshots or they expired', () => {
    assert.equal(selectScreenshotArtifact([]), null);
    assert.equal(selectScreenshotArtifact([{ id: 1, name: 'cypress-ui-screenshots-acf9274', expired: true }]), null);
    assert.equal(selectScreenshotArtifact([{ id: 1, name: 'cypress-ui-screenshots', expired: false }]), null);
  });

  it('takes the newest screenshot artifact when a run was repeated', () => {
    const picked = selectScreenshotArtifact([
      { id: 1, name: 'cypress-ui-screenshots-old', expired: false, created_at: '2026-12-08T10:00:00Z' },
      { id: 2, name: 'cypress-ui-screenshots-new', expired: false, created_at: '2026-12-08T12:00:00Z' },
    ]);
    assert.equal(picked?.id, 2);
  });
});

describe('selectChangedPairs', () => {
  it('keeps only screenshots whose bytes changed between base and head', () => {
    const pairs = selectChangedPairs(
      [entry('posts/a.png', 1000, 'aaa'), entry('posts/b.png', 1000, 'bbb')],
      [entry('posts/a.png', 3000, 'ccc'), entry('posts/b.png', 1000, 'bbb')],
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['posts/a.png']);
    assert.equal(pairs[0].before.sha256, 'aaa');
    assert.equal(pairs[0].after.sha256, 'ccc');
  });

  it('ignores screenshots that exist on only one side', () => {
    const pairs = selectChangedPairs([entry('only-before.png', 10, 'a')], [entry('only-after.png', 10, 'b')]);
    assert.deepEqual(pairs, []);
  });

  it('orders by how much the screenshot changed and caps the gallery', () => {
    const pairs = selectChangedPairs(
      [entry('small.png', 1000, 'a'), entry('big.png', 1000, 'b')],
      [entry('small.png', 1010, 'c'), entry('big.png', 5000, 'd')],
      1,
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['big.png']);
  });
});
