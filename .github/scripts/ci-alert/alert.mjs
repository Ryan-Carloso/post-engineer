import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { requestJson } from '../ci-health/github-api.mjs';

export const ALERT_MARKER = '<!-- main-ci-alert -->';
export const ALERT_TITLE = 'Main branch CI or security scan failure';
const BOT_AUTHOR_LOGIN = 'github-actions[bot]';
const WATCHED_WORKFLOWS = ['ci.yml', 'codeql.yml'];

const DECIDING_EVENTS = new Set(['push', 'schedule']);
const INCONCLUSIVE = new Set(['cancelled', 'skipped']);
const ISSUE_PAGES = 5;

export function latestDecidingRun(runs) {
  return runs.find((run) =>
    run.status === 'completed' &&
    DECIDING_EVENTS.has(run.event) &&
    run.head_branch === 'main' &&
    typeof run.conclusion === 'string' &&
    !INCONCLUSIVE.has(run.conclusion),
  );
}

export function decideAlert(latestRuns, existingIssue) {
  const failing = latestRuns.filter((run) => run !== undefined && run.conclusion !== 'success');
  const known = latestRuns.filter((run) => run !== undefined);
  if (failing.length > 0) {
    return { action: existingIssue === undefined ? 'open' : 'update', failing };
  }
  if (known.length === latestRuns.length && existingIssue !== undefined) {
    return { action: 'close', failing };
  }
  return { action: 'none', failing };
}

export function renderAlertBody(failing) {
  const lines = failing.map((run) =>
    `- ${run.name} concluded \`${run.conclusion}\` on commit \`${run.head_sha.slice(0, 12)}\`: [run](${run.html_url})`,
  );
  return [ALERT_MARKER, 'The latest completed run on `main` failed:', '', ...lines].join('\n');
}

async function findExistingIssue(request) {
  for (let page = 1; page <= ISSUE_PAGES; page += 1) {
    const issues = await request(`issues?state=open&per_page=100&page=${page}`);
    const found = issues.find((issue) => issue.pull_request === undefined && issue.user?.login === BOT_AUTHOR_LOGIN && typeof issue.body === 'string' && issue.body.includes(ALERT_MARKER));
    if (found !== undefined) {
      return found;
    }
    if (issues.length < 100) {
      return undefined;
    }
  }
  throw new Error(`The alert issue was not found in the first ${ISSUE_PAGES * 100} open issues; refusing to open a duplicate`);
}

export async function syncAlert(request) {
  const latestRuns = [];
  for (const workflow of WATCHED_WORKFLOWS) {
    const result = await request(`actions/workflows/${workflow}/runs?branch=main&status=completed&per_page=30`);
    latestRuns.push(latestDecidingRun(result.workflow_runs ?? []));
  }
  const existing = await findExistingIssue(request);
  const decision = decideAlert(latestRuns, existing);

  if (decision.action === 'open') {
    const created = await request('issues', { method: 'POST', body: { title: ALERT_TITLE, body: renderAlertBody(decision.failing) } });
    return { ...decision, issue: created.number };
  }
  if (decision.action === 'update') {
    await request(`issues/${existing.number}`, { method: 'PATCH', body: { body: renderAlertBody(decision.failing) } });
    return { ...decision, issue: existing.number };
  }
  if (decision.action === 'close') {
    await request(`issues/${existing.number}/comments`, {
      method: 'POST',
      body: { body: `${ALERT_MARKER}\nThe latest completed run of every watched workflow on \`main\` succeeded. Closing this alert.` },
    });
    await request(`issues/${existing.number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
    return { ...decision, issue: existing.number };
  }
  return decision;
}

async function main() {
  const apiUrl = process.env.GITHUB_API_URL;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if ([apiUrl, repository, token].some((value) => value === undefined || value.length === 0)) {
    throw new Error('GITHUB_API_URL, GITHUB_REPOSITORY, and GH_TOKEN are required');
  }
  const request = (endpoint, options) => requestJson(apiUrl, repository, token, endpoint, options);
  const result = await syncAlert(request);
  const target = result.issue === undefined ? '' : ` (issue #${result.issue})`;
  process.stdout.write(`main CI alert: ${result.action}${target}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
