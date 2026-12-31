import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALERT_MARKER,
  ALERT_TITLE,
  decideAlert,
  latestDecidingRun,
  renderAlertBody,
  syncAlert,
} from './alert.mjs';

const run = (overrides = {}) => ({
  name: 'CI',
  status: 'completed',
  event: 'push',
  head_branch: 'main',
  conclusion: 'success',
  head_sha: 'a'.repeat(40),
  html_url: 'https://github.com/o/r/actions/runs/1',
  ...overrides,
});

describe('latestDecidingRun', () => {
  it('skips cancelled, skipped, in-progress and pull request runs', () => {
    const runs = [
      run({ conclusion: 'cancelled' }),
      run({ conclusion: 'skipped' }),
      run({ status: 'in_progress', conclusion: null }),
      run({ event: 'pull_request', conclusion: 'failure' }),
      run({ head_branch: 'feature', conclusion: 'failure' }),
      run({ conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/9' }),
      run({ conclusion: 'success' }),
    ];

    assert.equal(latestDecidingRun(runs).html_url, 'https://github.com/o/r/actions/runs/9');
  });

  it('accepts scheduled runs on main', () => {
    assert.equal(latestDecidingRun([run({ event: 'schedule' })]).event, 'schedule');
  });

  it('returns undefined when no run is conclusive', () => {
    assert.equal(latestDecidingRun([run({ conclusion: 'cancelled' })]), undefined);
    assert.equal(latestDecidingRun([]), undefined);
  });
});

describe('decideAlert', () => {
  const issue = { number: 12 };

  it('opens an alert when a watched workflow failed and none exists', () => {
    const failed = run({ conclusion: 'failure' });
    assert.deepEqual(decideAlert([failed, run()], undefined), { action: 'open', failing: [failed] });
  });

  it('updates the existing alert when a workflow failed', () => {
    const failed = run({ conclusion: 'timed_out' });
    assert.equal(decideAlert([run(), failed], issue).action, 'update');
  });

  it('keeps the alert open while the other workflow is still failing', () => {
    const decision = decideAlert([run({ conclusion: 'failure' }), run()], issue);
    assert.equal(decision.action, 'update');
    assert.equal(decision.failing.length, 1);
  });

  it('closes the alert only when every watched workflow succeeded', () => {
    assert.equal(decideAlert([run(), run()], issue).action, 'close');
  });

  it('does not close the alert while a workflow has no conclusive run yet', () => {
    assert.equal(decideAlert([run(), undefined], issue).action, 'none');
  });

  it('does nothing when everything is green and no alert exists', () => {
    assert.equal(decideAlert([run(), run()], undefined).action, 'none');
  });
});

describe('renderAlertBody', () => {
  it('starts with the marker and links each failing run', () => {
    const body = renderAlertBody([run({ name: 'CodeQL Advanced', conclusion: 'failure' })]);
    assert.ok(body.startsWith(ALERT_MARKER));
    assert.ok(body.includes('CodeQL Advanced concluded `failure` on commit `aaaaaaaaaaaa`'));
    assert.ok(body.includes('(https://github.com/o/r/actions/runs/1)'));
  });
});

describe('syncAlert', () => {
  function fakeGitHub({ ciRuns, codeqlRuns, issues = [] }) {
    const calls = [];
    const request = async (endpoint, options = {}) => {
      calls.push({ endpoint, method: options.method ?? 'GET', body: options.body });
      if (endpoint.startsWith('actions/workflows/ci.yml/runs')) return { workflow_runs: ciRuns };
      if (endpoint.startsWith('actions/workflows/codeql.yml/runs')) return { workflow_runs: codeqlRuns };
      if (endpoint.startsWith('issues?')) return issues;
      if (endpoint === 'issues') return { number: 77 };
      return {};
    };
    return { request, calls };
  }
  const writes = (calls) => calls.filter((call) => call.method !== 'GET');
  const botAuthor = { login: 'github-actions[bot]' };

  it('opens one issue when CI fails on main and none is open', async () => {
    const { request, calls } = fakeGitHub({ ciRuns: [run({ conclusion: 'failure' })], codeqlRuns: [run({ name: 'CodeQL Advanced' })] });
    const result = await syncAlert(request);

    assert.equal(result.action, 'open');
    assert.equal(result.issue, 77);
    const [write] = writes(calls);
    assert.equal(write.endpoint, 'issues');
    assert.equal(write.body.title, ALERT_TITLE);
    assert.ok(write.body.body.includes(ALERT_MARKER));
    assert.equal(writes(calls).length, 1);
  });

  it('rewrites the existing issue body instead of opening a second issue', async () => {
    const issues = [{ number: 5, body: `${ALERT_MARKER}\nold`, user: botAuthor }];
    const { request, calls } = fakeGitHub({ ciRuns: [run()], codeqlRuns: [run({ name: 'CodeQL Advanced', conclusion: 'failure' })], issues });
    const result = await syncAlert(request);

    assert.equal(result.action, 'update');
    assert.deepEqual(writes(calls).map((call) => [call.method, call.endpoint]), [['PATCH', 'issues/5']]);
    assert.ok(writes(calls)[0].body.body.includes('CodeQL Advanced'));
  });

  it('ignores pull requests that quote the marker when looking for the alert issue', async () => {
    const issues = [{ number: 6, pull_request: {}, body: ALERT_MARKER, user: { login: 'someone-else' } }];
    const { request, calls } = fakeGitHub({ ciRuns: [run({ conclusion: 'failure' })], codeqlRuns: [run()], issues });

    assert.equal((await syncAlert(request)).action, 'open');
    assert.equal(writes(calls)[0].endpoint, 'issues');
  });

  it('opens a new issue instead of reusing an issue with the marker written by someone else', async () => {
    const issues = [{ number: 9, body: ALERT_MARKER, user: { login: 'someone-else' } }];
    const { request, calls } = fakeGitHub({ ciRuns: [run({ conclusion: 'failure' })], codeqlRuns: [run()], issues });

    const result = await syncAlert(request);

    assert.equal(result.action, 'open');
    assert.equal(result.issue, 77);
    assert.deepEqual(writes(calls).map((call) => [call.method, call.endpoint]), [['POST', 'issues']]);
  });

  it('finds the bot alert issue behind other issues that quote the marker', async () => {
    const issues = [
      { number: 9, body: ALERT_MARKER },
      { number: 8, body: ALERT_MARKER, user: { login: 'someone-else' } },
      { number: 5, body: ALERT_MARKER, user: botAuthor },
    ];
    const { request, calls } = fakeGitHub({ ciRuns: [run({ conclusion: 'failure' })], codeqlRuns: [run()], issues });

    const result = await syncAlert(request);

    assert.equal(result.action, 'update');
    assert.equal(result.issue, 5);
    assert.deepEqual(writes(calls).map((call) => [call.method, call.endpoint]), [['PATCH', 'issues/5']]);
  });

  it('comments and closes the issue once both workflows are green again', async () => {
    const issues = [{ number: 5, body: ALERT_MARKER, user: botAuthor }];
    const { request, calls } = fakeGitHub({ ciRuns: [run()], codeqlRuns: [run({ name: 'CodeQL Advanced' })], issues });
    const result = await syncAlert(request);

    assert.equal(result.action, 'close');
    assert.deepEqual(writes(calls).map((call) => [call.method, call.endpoint]), [
      ['POST', 'issues/5/comments'],
      ['PATCH', 'issues/5'],
    ]);
    assert.equal(writes(calls)[1].body.state, 'closed');
  });

  it('keeps the issue open when the newest CI run was cancelled and CodeQL is green but CI has no conclusive run', async () => {
    const issues = [{ number: 5, body: ALERT_MARKER, user: botAuthor }];
    const { request, calls } = fakeGitHub({ ciRuns: [run({ conclusion: 'cancelled' })], codeqlRuns: [run()], issues });

    assert.equal((await syncAlert(request)).action, 'none');
    assert.equal(writes(calls).length, 0);
  });

  it('decides from the latest state, not from which workflow finished last', async () => {
    const failedCi = run({ conclusion: 'failure' });
    const first = fakeGitHub({ ciRuns: [failedCi], codeqlRuns: [run()] });
    const second = fakeGitHub({ ciRuns: [failedCi], codeqlRuns: [run()] });

    assert.equal((await syncAlert(first.request)).action, (await syncAlert(second.request)).action);
  });

  it('refuses to open a duplicate when the open issue list is exhausted without a match', async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({ number: index + 1, body: 'unrelated' }));
    const { request } = fakeGitHub({ ciRuns: [run({ conclusion: 'failure' })], codeqlRuns: [run()], issues: page });

    await assert.rejects(syncAlert(request), /refusing to open a duplicate/);
  });

  it('propagates API failures', async () => {
    const request = async () => {
      throw new Error('GitHub API request failed (502): bad gateway');
    };

    await assert.rejects(syncAlert(request), /502/);
  });
});
