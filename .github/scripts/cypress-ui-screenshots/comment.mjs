import { readFile } from 'node:fs/promises';

const marker = '<!-- cypress-ui-screenshots -->';
const repository = requiredEnv('GITHUB_REPOSITORY');
const token = requiredEnv('GITHUB_TOKEN');
const apiUrl = requiredEnv('GITHUB_API_URL').replace(/\/$/, '');
const event = JSON.parse(await readFile(requiredEnv('GITHUB_EVENT_PATH'), 'utf8'));
const run = event.workflow_run;

if (!run || run.event !== 'pull_request' || !Array.isArray(run.pull_requests) || run.pull_requests.length === 0) {
  process.exit(0);
}

const pullRequest = run.pull_requests[0];
const pullNumber = pullRequest.number;
const baseSha = pullRequest.base?.sha;
const baseRef = pullRequest.base?.ref ?? 'base branch';
if (!pullNumber || !baseSha) {
  throw new Error('The completed CI run did not include a pull request number and base SHA.');
}

const headArtifacts = await listArtifacts(run.id);
const headArtifact = headArtifacts.find((artifact) => artifact.name.startsWith('cypress-ui-screenshots-'));
if (!headArtifact) {
  console.log(`No Cypress screenshot artifact found in workflow run ${run.id}; no PR comment was created.`);
  process.exit(0);
}

const baseArtifact = await findBaseArtifact(baseSha);
const comment = buildComment({
  baseRef,
  baseSha,
  baseArtifact,
  headSha: run.head_sha,
  headRunId: run.id,
  headArtifact,
});
await upsertPullRequestComment(pullNumber, comment);

async function findBaseArtifact(sha) {
  const response = await api(`/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&status=completed&per_page=100`);
  const successfulRuns = (response.workflow_runs ?? [])
    .filter((item) => item.head_sha === sha && item.conclusion === 'success')
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));

  for (const candidate of successfulRuns) {
    const artifacts = await listArtifacts(candidate.id);
    const artifact = artifacts.find((item) => item.name === `cypress-ui-screenshots-${sha}`);
    if (artifact) return { artifact, runId: candidate.id };
  }
  return null;
}

async function listArtifacts(runId) {
  const response = await api(`/repos/${repository}/actions/runs/${runId}/artifacts?per_page=100`);
  return (response.artifacts ?? []).filter((artifact) => !artifact.expired);
}

async function upsertPullRequestComment(number, body) {
  const comments = await api(`/repos/${repository}/issues/${number}/comments?per_page=100`);
  const existing = comments.find((item) => item.body?.includes(marker));
  if (existing) {
    await api(`/repos/${repository}/issues/comments/${existing.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ body }),
    });
    return;
  }
  await api(`/repos/${repository}/issues/${number}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

function buildComment({ baseRef: ref, baseSha: sha, baseArtifact: before, headSha: afterSha, headRunId, headArtifact: after }) {
  const safeRef = ref.replace(/[\\`|]/g, '\\$&').replace(/[\r\n]/g, ' ');
  const beforeLink = before
    ? `[Download before screenshots](${artifactUrl(before.runId, before.artifact.id)})`
    : `No screenshot artifact was found for base commit \`${shortSha(sha)}\`. The base workflow must have completed after screenshot artifacts were enabled.`;
  return [
    marker,
    '### Cypress UI screenshots',
    '',
    '| Version | Screenshots |',
    '| --- | --- |',
    `| Before — \`${safeRef}\` at \`${shortSha(sha)}\` | ${beforeLink} |`,
    `| After — PR at \`${shortSha(afterSha)}\` | [Download after screenshots](${artifactUrl(headRunId, after.id)}) |`,
    '',
    'These ZIP artifacts contain viewport screenshots from passing Cypress E2E cases. They expire after 30 days.',
  ].join('\n');
}

function artifactUrl(runId, artifactId) {
  return `https://github.com/${repository}/actions/runs/${runId}/artifacts/${artifactId}`;
}

function shortSha(sha) {
  return sha.slice(0, 7);
}

async function api(path, options = {}) {
  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
      ...options.headers,
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${options.method ?? 'GET'} ${path} failed with ${response.status}: ${await response.text()}`);
  }
  return response.json();
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}
