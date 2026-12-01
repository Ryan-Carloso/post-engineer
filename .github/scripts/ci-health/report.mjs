import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REQUIRED_CONTEXTS = ['review-workflows', 'secrets-hygiene', 'web', 'mcp', 'codecov/patch'];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TARGET_MS = 10 * 60 * 1000;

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

export function renderReport(summary, windowStart, windowEnd) {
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
    '',
    'Feedback time is measured from the latest CI workflow run creation to completion of the last required context on that PR head. This report is observational and does not change merge decisions.',
  ].join('\n');
}

async function requestJson(apiUrl, repository, token, endpoint) {
  const response = await fetch(`${apiUrl}/repos/${repository}/${endpoint}`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`GitHub API request failed (${response.status}): ${body.slice(0, 500)}`);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('GitHub API returned a non-JSON response');
  }
}

export function resolveRequiredContexts(checkRuns, statuses, workflowCreatedAt) {
  const contexts = new Map();
  for (const context of REQUIRED_CONTEXTS) {
    const check = checkRuns
      .filter((run) => run.name === context && run.completed_at !== null)
      .sort((left, right) => Date.parse(right.completed_at) - Date.parse(left.completed_at))[0];
    if (check !== undefined) {
      contexts.set(context, {
        completedAt: check.completed_at,
        passed: check.conclusion === 'success',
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
  const missing = REQUIRED_CONTEXTS.filter((context) => {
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

async function collectPrRuns(apiUrl, repository, token, windowStart) {
  const encodedStart = windowStart.toISOString().slice(0, 10);
  const allRuns = [];
  for (let page = 1; page <= 10; page += 1) {
    const query = new URLSearchParams({
      event: 'pull_request',
      per_page: '100',
      page: String(page),
      created: `>=${encodedStart}`,
    });
    const result = await requestJson(
      apiUrl,
      repository,
      token,
      `actions/workflows/ci.yml/runs?${query.toString()}`,
    );
    const pageRuns = result.workflow_runs ?? [];
    allRuns.push(...pageRuns);
    if (pageRuns.length < 100 || pageRuns.some((run) => Date.parse(run.created_at) < windowStart.getTime())) {
      break;
    }
  }

  const latestByPullRequest = new Map();
  for (const run of allRuns) {
    const pullRequest = run.pull_requests?.[0];
    const sha = pullRequest?.head?.sha ?? run.head_sha;
    const number = pullRequest?.number;
    if (
      run.status !== 'completed' ||
      typeof sha !== 'string' ||
      typeof number !== 'number' ||
      Date.parse(run.created_at) < windowStart.getTime()
    ) {
      continue;
    }
    const key = `${number}:${sha}`;
    const existing = latestByPullRequest.get(key);
    if (existing === undefined || Date.parse(run.created_at) > Date.parse(existing.created_at)) {
      latestByPullRequest.set(key, { number, sha, created_at: run.created_at });
    }
  }

  const samples = [];
  for (const run of latestByPullRequest.values()) {
    const [checkResult, statusResult] = await Promise.all([
      requestJson(apiUrl, repository, token, `commits/${run.sha}/check-runs?filter=latest&per_page=100`),
      requestJson(apiUrl, repository, token, `commits/${run.sha}/status`),
    ]);
    const workflowCreatedAt = Date.parse(run.created_at);
    const resolved = resolveRequiredContexts(checkResult.check_runs ?? [], statusResult.statuses ?? [], workflowCreatedAt);
    const completions = resolved.completions.map((context) => Date.parse(context.completedAt));
    const completion = completions.length === 0 ? Number.NaN : Math.max(...completions);
    samples.push({
      pullRequest: run.number,
      missing: resolved.missing,
      durationMs: Number.isFinite(completion) ? Math.max(0, completion - workflowCreatedAt) : 0,
      passed: resolved.passed,
    });
  }
  return samples;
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
  const samples = await collectPrRuns(apiUrl, repository, token, windowStart);
  const report = renderReport(summarizeSamples(samples), windowStart, windowEnd);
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
