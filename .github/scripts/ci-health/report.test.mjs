import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectPrRuns,
  fetchRequiredContexts,
  mapWithConcurrency,
  renderReport,
  requiredContextsFromRules,
  resolveRequiredContexts,
  summarizeSamples,
} from './report.mjs';

const REQUIRED = ['codecov/patch', 'mcp', 'review-workflows', 'secrets-hygiene', 'web'];
const WINDOW_START = new Date('2026-01-01T00:00:00Z');

describe('summarizeSamples', () => {
  it('uses the nearest-rank p95 for complete required-check samples', () => {
    const samples = Array.from({ length: 20 }, (_, index) => ({
      durationMs: (index + 1) * 60_000,
      missing: [],
      passed: index !== 2,
    }));

    assert.deepEqual(summarizeSamples(samples), {
      total: 20,
      complete: 20,
      incomplete: 0,
      failures: 1,
      underTarget: 10,
      p95Ms: 19 * 60_000,
      missingContexts: [],
    });
  });

  it('excludes incomplete samples from latency and failure rates but reports missing contexts', () => {
    const summary = summarizeSamples([
      { durationMs: 120_000, missing: [], passed: true },
      { durationMs: 0, missing: ['web', 'codecov/patch'], passed: false },
    ]);

    assert.deepEqual(summary, {
      total: 2,
      complete: 1,
      incomplete: 1,
      failures: 0,
      underTarget: 1,
      p95Ms: 120_000,
      missingContexts: ['codecov/patch', 'web'],
    });
  });

  it('reports absent measurements clearly when there are no complete samples', () => {
    const report = renderReport(summarizeSamples([]), new Date('2026-11-24T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));
    assert.match(report, /p95: not available/);
    assert.match(report, /failure rate: not available/);
  });
});

describe('resolveRequiredContexts', () => {
  it('joins the four required Actions checks with the required Codecov status', () => {
    const completedAt = '2026-01-01T00:05:00Z';
    const checkRuns = ['review-workflows', 'secrets-hygiene', 'web', 'mcp'].map((name) => ({
      name,
      completed_at: completedAt,
      conclusion: 'success',
    }));
    const statuses = [{ context: 'codecov/patch', updated_at: completedAt, state: 'success' }];

    assert.deepEqual(resolveRequiredContexts(checkRuns, statuses, Date.parse('2026-01-01T00:00:00Z'), REQUIRED), {
      completions: Array.from({ length: 5 }, () => ({ completedAt, passed: true })),
      missing: [],
      passed: true,
    });
  });

  it('does not count pending or stale required contexts as complete', () => {
    const checkRuns = ['review-workflows', 'secrets-hygiene', 'web', 'mcp'].map((name) => ({
      name,
      completed_at: '2026-01-01T00:05:00Z',
      conclusion: 'success',
    }));
    const statuses = [{ context: 'codecov/patch', updated_at: '2026-01-01T00:04:00Z', state: 'pending' }];
    const result = resolveRequiredContexts(checkRuns, statuses, Date.parse('2026-01-01T00:00:00Z'), REQUIRED);

    assert.deepEqual(result.missing, ['codecov/patch']);
    assert.equal(result.passed, false);
  });
});

describe('resolveRequiredContexts conclusions', () => {
  const created = Date.parse('2026-01-01T00:00:00Z');
  const run = (name, conclusion) => ({ name, completed_at: '2026-01-01T00:05:00Z', conclusion });

  it('treats a skipped or neutral required check as passing, as branch protection does', () => {
    const result = resolveRequiredContexts([run('web', 'skipped'), run('mcp', 'neutral')], [], created, ['web', 'mcp']);
    assert.equal(result.passed, true);
    assert.deepEqual(result.missing, []);
  });

  it('treats failure, cancelled and timed_out required checks as failing', () => {
    for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
      const result = resolveRequiredContexts([run('web', conclusion)], [], created, ['web']);
      assert.equal(result.passed, false, conclusion);
    }
  });

  it('measures only the contexts it is given', () => {
    const result = resolveRequiredContexts([run('web', 'success')], [], created, ['web']);
    assert.deepEqual(result.missing, []);
    assert.equal(result.completions.length, 1);
  });
});

describe('requiredContextsFromRules', () => {
  it('reads the required status check contexts from the branch rules, sorted and unique', () => {
    const rules = [
      { type: 'deletion' },
      { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'web' }, { context: 'mcp' }] } },
      { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'web' }] } },
    ];
    assert.deepEqual(requiredContextsFromRules(rules), ['mcp', 'web']);
  });

  it('fails instead of reporting on nothing when the branch has no required checks', () => {
    assert.throws(() => requiredContextsFromRules([{ type: 'deletion' }]), /no required status checks/);
    assert.throws(() => requiredContextsFromRules({ message: 'Not Found' }), /not a list/);
  });

  it('requests the rules of the given branch', async () => {
    const endpoints = [];
    const contexts = await fetchRequiredContexts(async (endpoint) => {
      endpoints.push(endpoint);
      return [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'web' }] } }];
    }, 'main');
    assert.deepEqual(contexts, ['web']);
    assert.deepEqual(endpoints, ['rules/branches/main']);
  });
});

describe('renderReport notes', () => {
  const render = (notes) => renderReport(summarizeSamples([]), WINDOW_START, new Date('2026-01-08T00:00:00Z'), notes);

  it('reports ignored runs and warns when the run window was truncated', () => {
    const report = render({ truncated: true, ignoredRuns: 3 });
    assert.match(report, /Runs without a head commit \(ignored\): 3/);
    assert.match(report, /WARNING: the window holds more than 1000 runs/);
  });

  it('omits the truncation warning for a complete window', () => {
    assert.ok(!render({ truncated: false, ignoredRuns: 0 }).includes('WARNING'));
  });
});

describe('collectPrRuns', () => {
  const createdAt = '2026-01-03T00:00:00Z';
  const workflowRun = (number, sha, created = createdAt) => ({
    status: 'completed',
    created_at: created,
    head_sha: sha,
    pull_requests: [{ number, head: { sha } }],
  });
  const passingChecks = (completedAt) => ({
    total_count: 4,
    check_runs: ['review-workflows', 'secrets-hygiene', 'web', 'mcp'].map((name) => ({
      name,
      completed_at: completedAt,
      conclusion: 'success',
    })),
  });
  const codecovStatus = (updatedAt) => ({
    total_count: 1,
    statuses: [{ context: 'codecov/patch', updated_at: updatedAt, state: 'success' }],
  });
  const apiFor = (runs, calls = []) => async (endpoint) => {
    calls.push(endpoint);
    if (endpoint.startsWith('actions/workflows/ci.yml/runs')) {
      return { workflow_runs: runs };
    }
    if (endpoint.includes('/check-runs')) {
      return passingChecks('2026-01-03T00:06:00Z');
    }
    return codecovStatus('2026-01-03T00:08:00Z');
  };

  it('measures a pull request head from workflow creation to its last required context', async () => {
    const { samples, truncated, ignoredRuns } = await collectPrRuns(apiFor([workflowRun(7, 'a'.repeat(40))]), WINDOW_START, REQUIRED);

    assert.equal(truncated, false);
    assert.equal(ignoredRuns, 0);
    assert.deepEqual(samples, [{ pullRequest: 7, missing: [], durationMs: 8 * 60_000, passed: true }]);
  });

  it('keeps only the latest run of the same pull request head', async () => {
    const sha = 'b'.repeat(40);
    const runs = [workflowRun(7, sha, '2026-01-03T00:00:00Z'), workflowRun(7, sha, '2026-01-03T00:02:00Z')];
    const { samples } = await collectPrRuns(apiFor(runs), WINDOW_START, REQUIRED);

    assert.equal(samples.length, 1);
    assert.equal(samples[0].durationMs, 6 * 60_000);
  });

  it('samples a run whose pull request is not listed, such as one from a fork, by its head commit', async () => {
    const sha = 'c'.repeat(40);
    const forkRun = { status: 'completed', created_at: createdAt, head_sha: sha, pull_requests: [] };
    const { samples, ignoredRuns } = await collectPrRuns(apiFor([forkRun]), WINDOW_START, REQUIRED);

    assert.deepEqual(samples, [{ pullRequest: null, missing: [], durationMs: 8 * 60_000, passed: true }]);
    assert.equal(ignoredRuns, 0);
  });

  it('counts runs without a head commit instead of dropping them silently', async () => {
    const broken = { status: 'completed', created_at: createdAt, pull_requests: [] };
    const { samples, ignoredRuns } = await collectPrRuns(apiFor([broken]), WINDOW_START, REQUIRED);

    assert.deepEqual(samples, []);
    assert.equal(ignoredRuns, 1);
  });

  it('skips runs that have not completed', async () => {
    const running = { ...workflowRun(9, 'd'.repeat(40)), status: 'in_progress' };
    const { samples, ignoredRuns } = await collectPrRuns(apiFor([running]), WINDOW_START, REQUIRED);

    assert.deepEqual(samples, []);
    assert.equal(ignoredRuns, 0);
  });

  it('follows pagination and flags truncation when the run window never ends', async () => {
    const pages = [];
    const fullPage = Array.from({ length: 100 }, () => ({
      status: 'in_progress',
      created_at: createdAt,
      head_sha: 'e'.repeat(40),
      pull_requests: [],
    }));
    const request = async (endpoint) => {
      pages.push(new URL(`https://example.test/${endpoint}`).searchParams.get('page'));
      return { workflow_runs: fullPage };
    };
    const { truncated } = await collectPrRuns(request, WINDOW_START, REQUIRED);

    assert.deepEqual(pages, Array.from({ length: 10 }, (_, index) => String(index + 1)));
    assert.equal(truncated, true);
  });

  it('stops paginating at a short page without flagging truncation', async () => {
    const pages = [];
    const request = async (endpoint) => {
      pages.push(endpoint);
      return { workflow_runs: [] };
    };
    const { truncated } = await collectPrRuns(request, WINDOW_START, REQUIRED);

    assert.equal(pages.length, 1);
    assert.equal(truncated, false);
  });

  it('refuses to undercount when a commit has more check runs than one page', async () => {
    const request = async (endpoint) => {
      if (endpoint.startsWith('actions/workflows/ci.yml/runs')) return { workflow_runs: [workflowRun(7, 'f'.repeat(40))] };
      if (endpoint.includes('/check-runs')) return { total_count: 101, check_runs: passingChecks('2026-01-03T00:06:00Z').check_runs };
      return codecovStatus('2026-01-03T00:08:00Z');
    };

    await assert.rejects(collectPrRuns(request, WINDOW_START, REQUIRED), /check runs for f+ exceed one page/);
  });

  it('refuses to undercount when a commit has more statuses than one page', async () => {
    const request = async (endpoint) => {
      if (endpoint.startsWith('actions/workflows/ci.yml/runs')) return { workflow_runs: [workflowRun(7, '1'.repeat(40))] };
      if (endpoint.includes('/check-runs')) return passingChecks('2026-01-03T00:06:00Z');
      return { total_count: 150, statuses: codecovStatus('2026-01-03T00:08:00Z').statuses };
    };

    await assert.rejects(collectPrRuns(request, WINDOW_START, REQUIRED), /statuses for 1+ exceed one page/);
  });

  it('propagates GitHub API failures instead of reporting partial data', async () => {
    const request = async () => {
      throw new Error('GitHub API request failed (500): boom');
    };

    await assert.rejects(collectPrRuns(request, WINDOW_START, REQUIRED), /GitHub API request failed \(500\)/);
  });

  it('requests full pages of check runs and statuses for the head commit', async () => {
    const calls = [];
    await collectPrRuns(apiFor([workflowRun(7, '2'.repeat(40))], calls), WINDOW_START, REQUIRED);

    assert.ok(calls.some((call) => call === `commits/${'2'.repeat(40)}/check-runs?filter=latest&per_page=100`));
    assert.ok(calls.some((call) => call === `commits/${'2'.repeat(40)}/status?per_page=100`));
  });
});

describe('mapWithConcurrency', () => {
  it('keeps result order and never exceeds the limit', async () => {
    let active = 0;
    let peak = 0;
    const results = await mapWithConcurrency([5, 1, 4, 2, 3, 6], 3, async (value) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, value));
      active -= 1;
      return value * 2;
    });

    assert.deepEqual(results, [10, 2, 8, 4, 6, 12]);
    assert.equal(peak, 3);
  });

  it('rejects when any task fails and handles an empty list', async () => {
    await assert.rejects(mapWithConcurrency([1, 2], 2, async (value) => {
      if (value === 2) throw new Error('boom');
      return value;
    }), /boom/);
    assert.deepEqual(await mapWithConcurrency([], 4, async () => 1), []);
  });
});
