import path from 'node:path';
import { pathToFileURL } from 'node:url';

const STALE_MS = 10 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
const MAX_BRANCH_PAGES = 20;
const MAX_PULL_REQUEST_PAGES = 50;
const COMMIT_DATE_CONCURRENCY = 8;
const REQUEST_TIMEOUT_MS = 30_000;
const ERROR_BODY_LIMIT = 500;
const WRITE_AUTHOR_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
export function isAssetBranch(name) {
  return name === 'ui-diff-assets';
}

function isStale(value, cutoff) {
  const time = Date.parse(value);
  return Number.isFinite(time) && time < cutoff;
}

function buildComment(entry) {
  const branchLine = entry.deleteBranch
    ? `The head branch \`${entry.headRef}\` will be deleted.`
    : `The head branch \`${entry.headRef}\` will be kept because ${entry.branchKeptReason}.`;
  return [
    'This pull request was closed automatically after 10 days without activity.',
    '',
    branchLine,
    `Head commit: \`${entry.headSha}\`. The branch can be recreated from this commit if the work resumes.`,
  ].join('\n');
}

export function planCleanup(input) {
  const cutoff = Date.parse(input.now) - STALE_MS;
  const branchesByName = new Map(input.branches.map((branch) => [branch.name, branch]));
  const sameRepoPullRequests = input.pullRequests.filter((pull) => pull.headRepo === input.repository);
  const openPullRequests = input.pullRequests.filter((pull) => pull.state === 'open');
  const pullRequestsByHead = new Map();
  for (const pull of sameRepoPullRequests) {
    const existing = pullRequestsByHead.get(pull.headRef) ?? [];
    existing.push(pull);
    pullRequestsByHead.set(pull.headRef, existing);
  }

  const closePullRequests = [];
  const deleteBranches = [];
  const skipped = [];
  const branchesQueuedForDeletion = new Set();

  function queueBranchDeletion(name, reason, pullRequestNumber, headSha) {
    if (branchesQueuedForDeletion.has(name)) {
      return;
    }
    branchesQueuedForDeletion.add(name);
    const entry = { name, reason };
    if (pullRequestNumber !== undefined) {
      entry.pullRequestNumber = pullRequestNumber;
    }
    if (headSha !== undefined) {
      entry.headSha = headSha;
    }
    deleteBranches.push(entry);
  }

  function keptReasonFor(pull) {
    if (pull.headRepo !== input.repository) {
      return 'it belongs to a fork';
    }
    const branch = branchesByName.get(pull.headRef);
    if (branch === undefined) {
      return 'it was not found in this repository';
    }
    if (pull.headRef === input.defaultBranch) {
      return 'it is the default branch';
    }
    if (branch.protected) {
      return 'it is a protected branch';
    }
    if (isAssetBranch(pull.headRef)) {
      return 'it is an asset branch';
    }
    const otherOpen = openPullRequests.filter((other) => other.number !== pull.number);
    const usedAsHead = otherOpen.some(
      (other) => other.headRepo === input.repository && other.headRef === pull.headRef,
    );
    const usedAsBase = otherOpen.some((other) => other.baseRef === pull.headRef);
    if (usedAsHead || usedAsBase) {
      return 'another open pull request uses it';
    }
    return null;
  }

  function closedBranchDeletion(branch, branchPullRequests) {
    if (typeof branch.headSha !== 'string') {
      return { keptReason: 'branch head commit is unavailable' };
    }
    const matching = branchPullRequests.filter((pull) => pull.headSha === branch.headSha);
    if (matching.length === 0) {
      return { keptReason: 'branch has newer commits than every closed pull request' };
    }
    const qualifies = (pull) => typeof pull.mergedAt === 'string'
      || WRITE_AUTHOR_ASSOCIATIONS.has(pull.authorAssociation);
    const qualifying = matching.find(
      (pull) => qualifies(pull) && isStale(pull.closedAt ?? pull.updatedAt, cutoff),
    );
    if (qualifying !== undefined) {
      return { pullRequestNumber: qualifying.number };
    }
    if (matching.some(qualifies)) {
      return { keptReason: 'matching closed pull request is younger than 10 days' };
    }
    return {
      keptReason: 'matching closed pull request was not merged and was not opened by someone with write access',
    };
  }

  for (const pull of openPullRequests) {
    if (!isStale(pull.updatedAt, cutoff)) {
      continue;
    }
    const stackChild = pull.headRepo === input.repository
      ? openPullRequests.find((other) => other.number !== pull.number && other.baseRef === pull.headRef)
      : undefined;
    if (stackChild !== undefined) {
      skipped.push({
        kind: 'pull-request',
        number: pull.number,
        name: pull.headRef,
        reason: `head branch is the base of open pull request #${stackChild.number}`,
      });
      continue;
    }
    const branchKeptReason = keptReasonFor(pull);
    const entry = {
      number: pull.number,
      headRef: pull.headRef,
      headSha: pull.headSha,
      deleteBranch: branchKeptReason === null,
      branchKeptReason,
    };
    entry.comment = buildComment(entry);
    closePullRequests.push(entry);
    if (entry.deleteBranch) {
      queueBranchDeletion(
        pull.headRef,
        `head branch of stale pull request #${pull.number}`,
        pull.number,
        branchesByName.get(pull.headRef)?.headSha ?? pull.headSha,
      );
    }
  }

  for (const branch of input.branches) {
    if (branchesQueuedForDeletion.has(branch.name)) {
      continue;
    }
    const branchPullRequests = pullRequestsByHead.get(branch.name) ?? [];
    const hasPullRequest = branchPullRequests.length > 0;
    const hasOpenPullRequest = branchPullRequests.some((pull) => pull.state === 'open');
    const allClosed = hasPullRequest && branchPullRequests.every((pull) => pull.state === 'closed');
    const lastCommitDate = input.lastCommitDates[branch.name];
    const noPullRequestStale = !hasPullRequest && lastCommitDate !== undefined && isStale(lastCommitDate, cutoff);
    const wouldDelete = allClosed || noPullRequestStale;

    const asset = isAssetBranch(branch.name);
    if (branch.name === input.defaultBranch || branch.protected || asset) {
      if (wouldDelete || (asset && !hasOpenPullRequest)) {
        const reason = branch.name === input.defaultBranch
          ? 'default branch is never deleted'
          : branch.protected
            ? 'protected branch is never deleted'
            : 'asset branch is never deleted';
        skipped.push({ kind: 'branch', name: branch.name, reason });
      }
      continue;
    }
    if (hasOpenPullRequest) {
      continue;
    }
    const baseChild = openPullRequests.find((other) => other.baseRef === branch.name);
    if (baseChild !== undefined && wouldDelete) {
      skipped.push({
        kind: 'branch',
        name: branch.name,
        reason: `branch is the base of open pull request #${baseChild.number}`,
      });
      continue;
    }
    if (allClosed) {
      const verdict = closedBranchDeletion(branch, branchPullRequests);
      if (verdict.keptReason !== undefined) {
        skipped.push({ kind: 'branch', name: branch.name, reason: verdict.keptReason });
      } else {
        queueBranchDeletion(
          branch.name,
          `head matches closed or merged pull request #${verdict.pullRequestNumber} older than 10 days`,
          undefined,
          branch.headSha,
        );
      }
      continue;
    }
    if (!hasPullRequest) {
      if (lastCommitDate === undefined) {
        skipped.push({ kind: 'branch', name: branch.name, reason: 'last commit date is unavailable' });
      } else if (noPullRequestStale && baseChild === undefined) {
        queueBranchDeletion(
          branch.name,
          'no pull request and last commit is older than 10 days',
          undefined,
          branch.headSha,
        );
      } else if (noPullRequestStale && baseChild !== undefined) {
        skipped.push({
          kind: 'branch',
          name: branch.name,
          reason: `branch is the base of open pull request #${baseChild.number}`,
        });
      }
    }
  }

  return { closePullRequests, deleteBranches, skipped };
}

function isNotFound(error) {
  return error?.status === 404 || /\(404\)/.test(error?.message ?? '');
}

export async function executePlan(plan, api, options = {}) {
  const dryRun = options.dryRun === true;
  const log = options.log ?? ((line) => process.stdout.write(`${line}\n`));
  const closed = [];
  const deleted = [];
  const errors = [];
  const blockedBranchDeletions = new Set();
  const headAt = (entry) => (typeof entry.headSha === 'string' ? ` at ${entry.headSha}` : '');

  for (const entry of plan.skipped) {
    const target = entry.kind === 'pull-request' ? `pull request #${entry.number}` : `branch ${entry.name}`;
    log(`skip ${target}: ${entry.reason}`);
  }

  for (const entry of plan.closePullRequests) {
    if (dryRun) {
      log(`dry-run: would comment on and close pull request #${entry.number} (head ${entry.headRef} at ${entry.headSha})`);
      continue;
    }
    try {
      await api.commentOnPullRequest(entry.number, entry.comment);
    } catch (error) {
      errors.push({ action: 'comment', target: `#${entry.number}`, message: error.message });
      log(`error commenting on pull request #${entry.number}: ${error.message}`);
      if (entry.deleteBranch) {
        blockedBranchDeletions.add(entry.headRef);
      }
      continue;
    }
    try {
      await api.closePullRequest(entry.number);
      closed.push(entry.number);
      log(`closed pull request #${entry.number} (head ${entry.headRef} at ${entry.headSha})`);
    } catch (error) {
      errors.push({ action: 'close', target: `#${entry.number}`, message: error.message });
      log(`error closing pull request #${entry.number}: ${error.message}`);
      if (entry.deleteBranch) {
        blockedBranchDeletions.add(entry.headRef);
      }
    }
  }

  for (const entry of plan.deleteBranches) {
    if (blockedBranchDeletions.has(entry.name)) {
      log(`skip deleting branch ${entry.name}: its pull request could not be closed`);
      continue;
    }
    if (dryRun) {
      log(`dry-run: would delete branch ${entry.name}${headAt(entry)}: ${entry.reason}`);
      continue;
    }
    try {
      await api.deleteBranch(entry.name);
      deleted.push(entry.name);
      log(`deleted branch ${entry.name}${headAt(entry)}: ${entry.reason}`);
    } catch (error) {
      if (isNotFound(error)) {
        deleted.push(entry.name);
        log(`branch ${entry.name} is already gone${headAt(entry)}: ${entry.reason}`);
      } else {
        errors.push({ action: 'delete-branch', target: entry.name, message: error.message });
        log(`error deleting branch ${entry.name}: ${error.message}`);
      }
    }
  }

  return { dryRun, closed, deleted, errors, skipped: plan.skipped };
}

export async function requestJson(apiUrl, repository, token, endpoint, options = {}) {
  const hasBody = options.body !== undefined;
  const url = endpoint.length === 0
    ? `${apiUrl}/repos/${repository}`
    : `${apiUrl}/repos/${repository}/${endpoint}`;
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(hasBody ? { 'content-type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    const error = new Error(`GitHub API request failed (${response.status}): ${body.slice(0, ERROR_BODY_LIMIT)}`);
    error.status = response.status;
    throw error;
  }
  if (body.length === 0) {
    return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('GitHub API returned a non-JSON response');
  }
}

async function fetchAllPages(request, endpoint, maxPages, label) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const separator = endpoint.includes('?') ? '&' : '?';
    const batch = await request(`${endpoint}${separator}per_page=${PAGE_SIZE}&page=${page}`);
    if (!Array.isArray(batch)) {
      throw new Error(`GitHub API returned a non-list response for ${label}`);
    }
    items.push(...batch);
    if (batch.length < PAGE_SIZE) {
      return items;
    }
  }
  throw new Error(`Refusing to clean up from a partial ${label} list beyond ${maxPages * PAGE_SIZE} entries`);
}

async function mapWithConcurrency(items, limit, work) {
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

async function main() {
  const apiUrl = process.env.GITHUB_API_URL;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if ([apiUrl, repository, token].some((value) => value === undefined || value.length === 0)) {
    throw new Error('GITHUB_API_URL, GITHUB_REPOSITORY, and GH_TOKEN are required');
  }
  const dryRun = process.env.DRY_RUN === 'true';
  const request = (endpoint, options) => requestJson(apiUrl, repository, token, endpoint, options);

  const repo = await request('');
  const defaultBranch = repo.default_branch;
  const rawBranches = await fetchAllPages(request, 'branches', MAX_BRANCH_PAGES, 'branches');
  const rawPullRequests = await fetchAllPages(request, 'pulls?state=all', MAX_PULL_REQUEST_PAGES, 'pull requests');
  const branches = rawBranches.map((branch) => ({
    name: branch.name,
    protected: branch.protected === true,
    headSha: branch.commit?.sha,
  }));
  const pullRequests = rawPullRequests.map((pull) => ({
    number: pull.number,
    state: pull.state,
    updatedAt: pull.updated_at,
    headRef: pull.head.ref,
    headSha: pull.head.sha,
    headRepo: pull.head.repo?.full_name ?? null,
    baseRef: pull.base.ref,
    mergedAt: pull.merged_at ?? null,
    closedAt: pull.closed_at ?? null,
    authorAssociation: pull.author_association ?? null,
  }));

  const headsWithPullRequest = new Set(
    pullRequests.filter((pull) => pull.headRepo === repository).map((pull) => pull.headRef),
  );
  const candidates = branches.filter((branch) => (
    branch.name !== defaultBranch
    && !branch.protected
    && !headsWithPullRequest.has(branch.name)
    && !isAssetBranch(branch.name)
  ));
  const fetchErrors = [];
  const lastCommitDates = {};
  await mapWithConcurrency(candidates, COMMIT_DATE_CONCURRENCY, async (branch) => {
    try {
      const commits = await request(`commits/${encodeURIComponent(branch.name)}?per_page=1`);
      const date = commits?.[0]?.commit?.committer?.date ?? commits?.[0]?.commit?.author?.date;
      if (typeof date === 'string') {
        lastCommitDates[branch.name] = date;
      }
    } catch (error) {
      fetchErrors.push({ action: 'last-commit', target: branch.name, message: error.message });
      process.stdout.write(`error reading last commit of branch ${branch.name}: ${error.message}\n`);
    }
  });

  const plan = planCleanup({
    now: new Date().toISOString(),
    repository,
    defaultBranch,
    branches,
    pullRequests,
    lastCommitDates,
  });
  const api = {
    commentOnPullRequest: (number, body) => request(`issues/${number}/comments`, { method: 'POST', body: { body } }),
    closePullRequest: (number) => request(`pulls/${number}`, { method: 'PATCH', body: { state: 'closed' } }),
    deleteBranch: (name) => request(`git/refs/heads/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  };
  process.stdout.write(
    `stale-cleanup${dryRun ? ' (dry-run)' : ''}: ${branches.length} branches, ${pullRequests.length} pull requests, `
    + `${plan.closePullRequests.length} to close, ${plan.deleteBranches.length} branches to delete, ${plan.skipped.length} skipped\n`,
  );
  const result = await executePlan(plan, api, { dryRun });
  const errors = [...fetchErrors, ...result.errors];
  process.stdout.write(
    `stale-cleanup done: closed ${result.closed.length}, deleted ${result.deleted.length}, errors ${errors.length}\n`,
  );
  if (errors.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
