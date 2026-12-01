import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderReport, resolveRequiredContexts, summarizeSamples } from './report.mjs';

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

    assert.deepEqual(resolveRequiredContexts(checkRuns, statuses, Date.parse('2026-01-01T00:00:00Z')), {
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
    const result = resolveRequiredContexts(checkRuns, statuses, Date.parse('2026-01-01T00:00:00Z'));

    assert.deepEqual(result.missing, ['codecov/patch']);
    assert.equal(result.passed, false);
  });
});
