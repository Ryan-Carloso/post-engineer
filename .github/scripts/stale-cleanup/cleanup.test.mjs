import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { executePlan, planCleanup } from './cleanup.mjs';

const NOW = '2026-12-07T00:00:00.000Z';
const STALE = '2026-11-20T00:00:00.000Z';
const RECENT = '2026-12-05T00:00:00.000Z';
const CUTOFF = '2026-11-27T00:00:00.000Z';
const REPO = 'Ryan-Carloso/post-engineer';

function branch(name, isProtected = false) {
  return { name, protected: isProtected };
}

function pr(overrides = {}) {
  return {
    number: 1,
    state: 'open',
    updatedAt: STALE,
    headRef: 'feat/thing',
    headSha: 'abc123',
    headRepo: REPO,
    baseRef: 'main',
    ...overrides,
  };
}

function plan(overrides = {}) {
  return planCleanup({
    now: NOW,
    repository: REPO,
    defaultBranch: 'main',
    branches: [branch('main'), branch('feat/thing')],
    pullRequests: [],
    lastCommitDates: {},
    ...overrides,
  });
}

function deletedNames(result) {
  return result.deleteBranches.map((entry) => entry.name);
}

describe('planCleanup stale open pull requests', () => {
  it('closes a stale open PR and deletes its head branch with a comment naming the head SHA', () => {
    const result = plan({ pullRequests: [pr()] });
    assert.equal(result.closePullRequests.length, 1);
    assert.equal(result.closePullRequests[0].number, 1);
    assert.equal(result.closePullRequests[0].deleteBranch, true);
    assert.match(result.closePullRequests[0].comment, /10 days without activity/);
    assert.match(result.closePullRequests[0].comment, /feat\/thing/);
    assert.match(result.closePullRequests[0].comment, /abc123/);
    assert.match(result.closePullRequests[0].comment, /deleted/);
    assert.deepEqual(deletedNames(result), ['feat/thing']);
  });

  it('leaves recent and exactly-ten-days-old open PRs untouched', () => {
    const result = plan({
      pullRequests: [
        pr({ number: 1, updatedAt: RECENT }),
        pr({ number: 2, updatedAt: CUTOFF, headRef: 'feat/other' }),
      ],
      branches: [branch('main'), branch('feat/thing'), branch('feat/other')],
    });
    assert.deepEqual(result.closePullRequests, []);
    assert.deepEqual(result.deleteBranches, []);
  });

  it('skips a stale open PR whose head branch is the base of another open PR', () => {
    const result = plan({
      pullRequests: [
        pr({ number: 1 }),
        pr({ number: 2, updatedAt: RECENT, headRef: 'feat/child', baseRef: 'feat/thing' }),
      ],
      branches: [branch('main'), branch('feat/thing'), branch('feat/child')],
    });
    assert.deepEqual(result.closePullRequests, []);
    assert.deepEqual(result.deleteBranches, []);
    assert.equal(result.skipped.length, 1);
    assert.equal(result.skipped[0].number, 1);
    assert.match(result.skipped[0].reason, /base of open pull request #2/);
  });

  it('closes a stale fork PR without deleting any branch', () => {
    const result = plan({
      pullRequests: [pr({ headRepo: 'someone/post-engineer' })],
    });
    assert.equal(result.closePullRequests.length, 1);
    assert.equal(result.closePullRequests[0].deleteBranch, false);
    assert.match(result.closePullRequests[0].comment, /fork/);
    assert.match(result.closePullRequests[0].comment, /abc123/);
    assert.deepEqual(result.deleteBranches, []);
  });

  it('closes a stale open PR on the ui-diff-assets branch but keeps the branch', () => {
    const result = plan({
      branches: [branch('main'), branch('ui-diff-assets')],
      pullRequests: [pr({ headRef: 'ui-diff-assets' })],
    });
    assert.equal(result.closePullRequests.length, 1);
    assert.equal(result.closePullRequests[0].deleteBranch, false);
    assert.match(result.closePullRequests[0].comment, /asset/);
    assert.deepEqual(result.deleteBranches, []);
  });

  it('keeps the head branch when another open PR also uses it as head', () => {
    const result = plan({
      pullRequests: [
        pr({ number: 1 }),
        pr({ number: 2, updatedAt: RECENT }),
      ],
    });
    assert.equal(result.closePullRequests.length, 1);
    assert.equal(result.closePullRequests[0].deleteBranch, false);
    assert.deepEqual(result.deleteBranches, []);
  });

  it('keeps a protected head branch while still closing the stale PR', () => {
    const result = plan({
      branches: [branch('main'), branch('feat/thing', true)],
      pullRequests: [pr()],
    });
    assert.equal(result.closePullRequests.length, 1);
    assert.equal(result.closePullRequests[0].deleteBranch, false);
    assert.deepEqual(result.deleteBranches, []);
  });
});

describe('planCleanup branch deletion', () => {
  it('deletes a branch whose PRs are all closed or merged, even when recent', () => {
    const result = plan({
      pullRequests: [pr({ state: 'closed', updatedAt: RECENT })],
    });
    assert.deepEqual(deletedNames(result), ['feat/thing']);
    assert.match(result.deleteBranches[0].reason, /closed or merged/);
  });

  it('deletes a no-PR branch whose last commit is older than ten days', () => {
    const result = plan({ lastCommitDates: { 'feat/thing': STALE } });
    assert.deepEqual(deletedNames(result), ['feat/thing']);
  });

  it('keeps a no-PR branch with a recent or exactly-ten-days-old last commit', () => {
    for (const date of [RECENT, CUTOFF]) {
      const result = plan({ lastCommitDates: { 'feat/thing': date } });
      assert.deepEqual(result.deleteBranches, [], date);
    }
  });

  it('skips a no-PR branch when its last commit date is unavailable', () => {
    const result = plan();
    assert.deepEqual(result.deleteBranches, []);
    assert.ok(result.skipped.some((entry) => entry.name === 'feat/thing' && /last commit/.test(entry.reason)));
  });

  it('never deletes the default branch or a protected branch', () => {
    const result = plan({
      branches: [branch('main'), branch('release', true)],
      pullRequests: [
        pr({ number: 1, state: 'closed', headRef: 'main' }),
        pr({ number: 2, state: 'closed', headRef: 'release' }),
      ],
    });
    assert.deepEqual(result.deleteBranches, []);
    assert.ok(result.skipped.some((entry) => entry.name === 'main'));
    assert.ok(result.skipped.some((entry) => entry.name === 'release'));
  });

  it('never deletes the ui-diff-assets branch', () => {
    const closedPrResult = plan({
      branches: [branch('main'), branch('ui-diff-assets')],
      pullRequests: [pr({ state: 'closed', headRef: 'ui-diff-assets' })],
    });
    assert.deepEqual(closedPrResult.deleteBranches, []);
    assert.ok(closedPrResult.skipped.some((entry) => entry.name === 'ui-diff-assets' && /asset/.test(entry.reason)));

    const noPrResult = plan({
      branches: [branch('main'), branch('ui-diff-assets')],
      lastCommitDates: { 'ui-diff-assets': STALE },
    });
    assert.deepEqual(noPrResult.deleteBranches, []);
    assert.ok(noPrResult.skipped.some((entry) => entry.name === 'ui-diff-assets' && /asset/.test(entry.reason)));
  });

  it('deletes a stale no-PR docs image branch like any other branch', () => {
    const result = plan({
      branches: [branch('main'), branch('docs/915-image')],
      lastCommitDates: { 'docs/915-image': STALE },
    });
    assert.deepEqual(deletedNames(result), ['docs/915-image']);
  });

  it('deletes a pr-assets branch whose PRs are all closed like any other branch', () => {
    const result = plan({
      branches: [branch('main'), branch('pr-assets-482')],
      pullRequests: [pr({ state: 'closed', headRef: 'pr-assets-482' })],
    });
    assert.deepEqual(deletedNames(result), ['pr-assets-482']);
  });

  it('deletes a docs branch with a closed PR like any other branch', () => {
    const result = plan({
      branches: [branch('main'), branch('docs/plain-notes')],
      pullRequests: [pr({ state: 'closed', headRef: 'docs/plain-notes' })],
    });
    assert.deepEqual(deletedNames(result), ['docs/plain-notes']);
  });

  it('keeps a closed-PR branch that is the base of an open PR', () => {
    const result = plan({
      branches: [branch('main'), branch('feat/thing'), branch('feat/child')],
      pullRequests: [
        pr({ number: 1, state: 'closed' }),
        pr({ number: 2, updatedAt: RECENT, headRef: 'feat/child', baseRef: 'feat/thing' }),
      ],
    });
    assert.deepEqual(result.deleteBranches, []);
    assert.ok(result.skipped.some((entry) => entry.name === 'feat/thing' && /base of open pull request #2/.test(entry.reason)));
  });

  it('does not treat a fork PR as the branch pull request', () => {
    const result = plan({
      pullRequests: [pr({ state: 'closed', headRepo: 'someone/post-engineer' })],
      lastCommitDates: { 'feat/thing': RECENT },
    });
    assert.deepEqual(result.deleteBranches, []);
  });
});

describe('executePlan', () => {
  function fakeApi(failures = {}) {
    const calls = [];
    return {
      calls,
      async commentOnPullRequest(number, body) {
        calls.push(['comment', number, body]);
        if (failures.comment === number) throw new Error('comment failed');
      },
      async closePullRequest(number) {
        calls.push(['close', number]);
        if (failures.close === number) throw new Error('close failed');
      },
      async deleteBranch(name) {
        calls.push(['delete', name]);
        if (failures.deleteStatus !== undefined && failures.deleteName === name) {
          const error = new Error(`GitHub API request failed (${failures.deleteStatus}): nope`);
          error.status = failures.deleteStatus;
          throw error;
        }
      },
    };
  }

  it('dry run logs the plan and makes no mutations', async () => {
    const api = fakeApi();
    const logs = [];
    const result = await executePlan(plan({ pullRequests: [pr()] }), api, {
      dryRun: true,
      log: (line) => logs.push(line),
    });
    assert.deepEqual(api.calls, []);
    assert.deepEqual(result.errors, []);
    assert.ok(logs.some((line) => /dry-run/.test(line) && /#1/.test(line)));
    assert.ok(logs.some((line) => /dry-run/.test(line) && /feat\/thing/.test(line)));
  });

  it('comments before closing and deletes the branch after closing', async () => {
    const api = fakeApi();
    const result = await executePlan(plan({ pullRequests: [pr()] }), api, { log: () => {} });
    assert.deepEqual(api.calls.map((call) => call[0]), ['comment', 'close', 'delete']);
    assert.deepEqual(result.closed, [1]);
    assert.deepEqual(result.deleted, ['feat/thing']);
    assert.deepEqual(result.errors, []);
  });

  it('does not close or delete when the comment fails, and still processes other PRs', async () => {
    const api = fakeApi({ comment: 1 });
    const planned = plan({
      branches: [branch('main'), branch('feat/thing'), branch('feat/other')],
      pullRequests: [pr({ number: 1 }), pr({ number: 2, headRef: 'feat/other' })],
    });
    const result = await executePlan(planned, api, { log: () => {} });
    assert.deepEqual(api.calls.map((call) => call.slice(0, 2)), [
      ['comment', 1],
      ['comment', 2],
      ['close', 2],
      ['delete', 'feat/other'],
    ]);
    assert.equal(result.errors.length, 1);
    assert.deepEqual(result.closed, [2]);
  });

  it('does not delete the branch when closing fails', async () => {
    const api = fakeApi({ close: 1 });
    const result = await executePlan(plan({ pullRequests: [pr()] }), api, { log: () => {} });
    assert.deepEqual(api.calls.map((call) => call[0]), ['comment', 'close']);
    assert.equal(result.errors.length, 1);
    assert.deepEqual(result.deleted, []);
  });

  it('treats a 404 branch delete as already gone', async () => {
    const api = fakeApi({ deleteStatus: 404, deleteName: 'feat/thing' });
    const result = await executePlan(plan({ pullRequests: [pr()] }), api, { log: () => {} });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.deleted, ['feat/thing']);
  });

  it('collects other delete errors and keeps going', async () => {
    const api = fakeApi({ deleteStatus: 500, deleteName: 'feat/thing' });
    const planned = plan({
      branches: [branch('main'), branch('feat/thing'), branch('feat/other')],
      pullRequests: [
        pr({ number: 1, state: 'closed' }),
        pr({ number: 2, state: 'closed', headRef: 'feat/other' }),
      ],
    });
    const result = await executePlan(planned, api, { log: () => {} });
    assert.equal(result.errors.length, 1);
    assert.deepEqual(result.deleted, ['feat/other']);
  });
});
