import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { requestJson } from './github-api.mjs';

const DEFAULT_BRANCH = 'main';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TARGET_MS = 10 * 60 * 1000;
const PAGE_SIZE = 100;
const SAMPLE_CONCURRENCY = 8;
const MAX_RUN_PAGES = 10;
const PASSING_CONCLUSIONS = new Set(['success', 'skipped', 'neutral']);

export function summarizeSamples(samples) {
  const complete = samples.filter((sample) => sample.missing.length === 0);
  const durations = complete.map((sample) => sample.durationMs).sort((a, b) => a - b);
  const failures = complete.filter((sample) => !sample.passed).length;
  const underTarget = durations.filter((duration) => duration <= TARGET_MS).length;
  const p95Index = durations.length === 0 ? -1 : Math.ceil(durations.length * 0.95) - 1;

  return {
    total: samples.length,
    complete: complete.length,
    incomplete: samples.length - complete.length,
    failures,
    underTarget,
    p95Ms: p95Index < 0 ? null : durations[p95Index],
    missingContexts: [...new Set(samples.flatMap((sample) => sample.missing))].sort(),
  };
}

export function renderReport(summary, windowStart, windowEnd, notes = { truncated: false, ignoredRuns: 0 }) {
  const date = (value) => value.toISOString().slice(0, 10);
  const p95 = summary.p95Ms === null ? 'not available' : `${(summary.p95Ms / 60_000).toFixed(1)} minutes`;
  const targetRate = summary.complete === 0
    ? 'not available'
    : `${summary.underTarget}/${summary.complete} complete samples`;
  const failureRate = summary.complete === 0
    ? 'not available'
    : `${((summary.failures / summary.complete) * 100).toFixed(1)}% (${summary.failures}/${summary.complete})`;
  const missing = summary.missingContexts.length === 0
    ? 'none'
    : summary.missingContexts.map((context) => `\`${context}\``).join(', ');

  return [
    `## CI health report (${date(windowStart)} to ${date(windowEnd)})`,
    '',
    `- PR head samples: ${summary.total}`,
    `- Complete required-check samples: ${summary.complete}; incomplete: ${summary.incomplete}`,
    `- Required-check feedback p95: ${p95} (initial target: 10 minutes)`,
    `- Samples within target: ${targetRate}`,
    `- Required-check failure rate: ${failureRate}`,
    `- Missing required contexts: ${missing}`,
    `- Runs without a head commit (ignored): ${notes.ignoredRuns}`,
    ...(notes.truncated ? [`- WARNING: the window holds more than ${MAX_RUN_PAGES * PAGE_SIZE} runs; older runs were not sampled.`] : []),
    '',
    'Feedback time is measured from the latest CI workflow run creation to completion of the last required context on that PR head. This report is observational and does not change merge decisions.',
  ].join('\n');
}

export async function mapWithConcurrency(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function requiredContextsFromRules(rules) {
  if (!Array.isArray(rules)) {
    throw new Error('GitHub branch rules response is not a list');
  }
  const contexts = rules
    .filter((rule) => rule?.type === 'required_status_checks')
    .flatMap((rule) => rule.parameters?.required_status_checks ?? [])
    .map((check) => check?.context)
    .filter((context) => typeof context === 'string' && context.length > 0);
  if (contexts.length === 0) {
    throw new Error('The default branch has no required status checks to measure');
  }
  return [...new Set(contexts)].sort();
}

export function resolveRequiredContexts(checkRuns, statuses, workflowCreatedAt, requiredContexts) {
  const contexts = new Map();
  for (const context of requiredContexts) {
    const check = checkRuns
      .filter((run) => run.name === context && run.completed_at !== null)
      .sort((left, right) => Date.parse(right.completed_at) - Date.parse(left.completed_at))[0];
    if (check !== undefined) {
      contexts.set(context, {
        completedAt: check.completed_at,
        passed: PASSING_CONCLUSIONS.has(check.conclusion),
      });
      continue;
    }

    const status = statuses
      .filter((item) => item.context === context && item.state !== 'pending')
      .sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at))[0];
    if (status !== undefined) {
      contexts.set(context, {
        completedAt: status.updated_at,
        passed: status.state === 'success',
      });
    }
  }
  const missing = requiredContexts.filter((context) => {
    const completion = contexts.get(context)?.completedAt;
    return completion === undefined || Date.parse(completion) < workflowCreatedAt;
  });
  const completions = [...contexts.values()];
  return {
    completions,
    missing,
    passed: missing.length === 0 && completions.every((context) => context.passed),
  };
}

export async function fetchRequiredContexts(request, branch) {
  return requiredContextsFromRules(await request(`rules/branches/${encodeURIComponent(branch)}`));
}

function assertComplete(result, listed, label, sha) {
  if (typeof result.total_count === 'number' && result.total_count > listed.length) {
    throw new Error(`${label} for ${sha} exceed one page (${result.total_count} > ${listed.length}); refusing to undercount`);
  }
}

export async function collectPrRuns(request, windowStart, requiredContexts) {
  const encodedStart = windowStart.toISOString().slice(0, 10);
  const allRuns = [];
  let truncated = false;
  for (let page = 1; page <= MAX_RUN_PAGES; page += 1) {
    const query = new URLSearchParams({
      event: 'pull_request',
      per_page: String(PAGE_SIZE),
      page: String(page),
      created: `>=${encodedStart}`,
    });
    const result = await request(`actions/workflows/ci.yml/runs?${query.toString()}`);
    const pageRuns = result.workflow_runs ?? [];
    allRuns.push(...pageRuns);
    if (pageRuns.length < PAGE_SIZE || pageRuns.some((run) => Date.parse(run.created_at) < windowStart.getTime())) {
      break;
    }
    truncated = page === MAX_RUN_PAGES;
  }

  const latestByPullRequest = new Map();
  let ignoredRuns = 0;
  for (const run of allRuns) {
    const pullRequest = run.pull_requests?.[0];
    const sha = pullRequest?.head?.sha ?? run.head_sha;
    const number = typeof pullRequest?.number === 'number' ? pullRequest.number : null;
    if (run.status !== 'completed' || Date.parse(run.created_at) < windowStart.getTime()) {
      continue;
    }
    if (typeof sha !== 'string' || sha.length === 0) {
      ignoredRuns += 1;
      continue;
    }
    const key = sha;
    const existing = latestByPullRequest.get(key);
    if (existing === undefined || Date.parse(run.created_at) > Date.parse(existing.created_at)) {
      latestByPullRequest.set(key, { number, sha, created_at: run.created_at });
    }
  }

  const samples = await mapWithConcurrency([...latestByPullRequest.values()], SAMPLE_CONCURRENCY, async (run) => {
    const [checkResult, statusResult] = await Promise.all([
      request(`commits/${run.sha}/check-runs?filter=latest&per_page=${PAGE_SIZE}`),
      request(`commits/${run.sha}/status?per_page=${PAGE_SIZE}`),
    ]);
    const checkRuns = checkResult.check_runs ?? [];
    const statuses = statusResult.statuses ?? [];
    assertComplete(checkResult, checkRuns, 'check runs', run.sha);
    assertComplete(statusResult, statuses, 'statuses', run.sha);
    const workflowCreatedAt = Date.parse(run.created_at);
    const resolved = resolveRequiredContexts(checkRuns, statuses, workflowCreatedAt, requiredContexts);
    const completions = resolved.completions.map((context) => Date.parse(context.completedAt));
    const completion = completions.length === 0 ? Number.NaN : Math.max(...completions);
    return {
      pullRequest: run.number,
      missing: resolved.missing,
      durationMs: Number.isFinite(completion) ? Math.max(0, completion - workflowCreatedAt) : 0,
      passed: resolved.passed,
    };
  });
  return { samples, truncated, ignoredRuns };
}

async function main() {
  const apiUrl = process.env.GITHUB_API_URL;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if ([apiUrl, repository, token, summaryPath].some((value) => value === undefined || value.length === 0)) {
    throw new Error('GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN, and GITHUB_STEP_SUMMARY are required');
  }

  const windowEnd = new Date();
  const windowStart = new Date(windowEnd.getTime() - WEEK_MS);
  const request = (endpoint) => requestJson(apiUrl, repository, token, endpoint);
  const requiredContexts = await fetchRequiredContexts(request, DEFAULT_BRANCH);
  const { samples, truncated, ignoredRuns } = await collectPrRuns(request, windowStart, requiredContexts);
  const report = renderReport(summarizeSamples(samples), windowStart, windowEnd, { truncated, ignoredRuns });
  const { appendFile } = await import('node:fs/promises');
  await appendFile(summaryPath, `${report}\n`);
  process.stdout.write(`${report}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
