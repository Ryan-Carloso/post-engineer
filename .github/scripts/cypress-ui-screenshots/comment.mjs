import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { selectTrulyChangedPairs } from './png-diff.mjs';

const marker = '<!-- cypress-ui-screenshots -->';
const sectionStart = '<!-- cypress-ui-screenshots:start -->';
const sectionEnd = '<!-- cypress-ui-screenshots:end -->';
const artifactPrefix = 'cypress-ui-screenshots-';
const assetsBranch = 'ui-diff-assets';
const maxPairs = 8;
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const maxScreenshotBytes = 10 * 1024 * 1024;
const allowedChunkTypes = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'pHYs', 'bKGD', 'sBIT', 'tIME']);
const exactChunkLengths = new Map([['gAMA', 4], ['cHRM', 32], ['sRGB', 1], ['pHYs', 9], ['tIME', 7]]);
const maxChunkLengths = new Map([['PLTE', 768], ['tRNS', 256], ['bKGD', 6], ['sBIT', 4]]);

export function validateScreenshotBytes(bytes) {
  if (bytes.length < 45 || bytes.length > maxScreenshotBytes) {
    throw new Error(`Rejected screenshot of ${bytes.length} bytes`);
  }
  if (!bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new Error('Rejected screenshot that is not a PNG');
  }
  let offset = pngSignature.length;
  let sawHeader = false;
  let sawImageData = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const chunkEnd = dataEnd + 4;
    if (chunkEnd > bytes.length) {
      throw new Error(`Rejected truncated PNG chunk ${type}`);
    }
    if (!allowedChunkTypes.has(type)) {
      throw new Error(`Rejected PNG with unexpected chunk ${type}`);
    }
    if (exactChunkLengths.has(type) && exactChunkLengths.get(type) !== length) {
      throw new Error(`Rejected PNG chunk ${type} with an unexpected length`);
    }
    if (maxChunkLengths.has(type) && length > maxChunkLengths.get(type)) {
      throw new Error(`Rejected PNG chunk ${type} larger than allowed`);
    }
    if (!sawHeader) {
      if (type !== 'IHDR' || length !== 13) {
        throw new Error('Rejected PNG without an IHDR header');
      }
      const width = bytes.readUInt32BE(dataStart);
      const height = bytes.readUInt32BE(dataStart + 4);
      if (width === 0 || height === 0 || width > 8192 || height > 8192) {
        throw new Error('Rejected PNG with an implausible size');
      }
      sawHeader = true;
    }
    if (type === 'IDAT') sawImageData = true;
    const expected = bytes.readUInt32BE(dataEnd);
    const actual = crc32(bytes.subarray(offset + 4, dataEnd)) >>> 0;
    if (actual !== expected) {
      throw new Error(`Rejected PNG chunk ${type} with a bad checksum`);
    }
    if (type === 'IEND') {
      if (!sawImageData) {
        throw new Error('Rejected PNG without image data');
      }
      if (chunkEnd !== bytes.length) {
        throw new Error('Rejected PNG with trailing data');
      }
      return bytes;
    }
    offset = chunkEnd;
  }
  throw new Error('Rejected PNG without an IEND chunk');
}

export function selectScreenshotArtifact(artifacts) {
  return (
    artifacts
      .filter((artifact) => artifact.expired !== true && typeof artifact.name === 'string' && artifact.name.startsWith(artifactPrefix))
      .sort((left, right) => Date.parse(right.created_at ?? '') - Date.parse(left.created_at ?? ''))[0] ?? null
  );
}

export function hasUiChanges(files) {
  return files.some((file) => {
    if (/__tests__|\/cypress\/|\.test\.|\.cy\.ts$/.test(file)) return false;
    return file.startsWith('shared/') || /^apps\/web\/(app|components|lib|styles|public)\//.test(file);
  });
}

export function workflowRunContext(event, repository) {
  const run = event.workflow_run;
  if (run?.event !== 'pull_request' || run.conclusion === 'cancelled') return null;
  if (run.head_repository?.full_name !== repository) return null;
  const pullNumber = run.pull_requests?.[0]?.number;
  if (typeof pullNumber !== 'number' || typeof run.head_sha !== 'string' || typeof run.id !== 'number') return null;
  return { pullNumber, headSha: run.head_sha, headRunId: run.id };
}

export async function cypressRan(api, repository, runId) {
  const response = await api(`/repos/${repository}/actions/runs/${runId}/jobs?per_page=100`);
  const job = (response.jobs ?? []).find((item) => item.name === 'cypress');
  return job !== undefined && job.conclusion !== 'skipped';
}

export async function fetchCurrentPullRequest(api, repository, pullNumber, headSha) {
  const pull = await api(`/repos/${repository}/pulls/${pullNumber}`);
  if (pull.head?.sha !== headSha) return null;
  return { baseSha: pull.base.sha };
}

async function main() {
  const repository = requiredEnv('GITHUB_REPOSITORY');
  const token = requiredEnv('GITHUB_TOKEN');
  const apiUrl = requiredEnv('GITHUB_API_URL').replace(/\/$/, '');
  const event = JSON.parse(await readFile(requiredEnv('GITHUB_EVENT_PATH'), 'utf8'));
  const context = workflowRunContext(event, repository);
  if (context === null) return;
  const { pullNumber, headSha, headRunId } = context;

  const api = (url, options = {}) => request(apiUrl, token, url, options);
  if (!(await cypressRan(api, repository, headRunId))) {
    console.log(`Cypress did not run in workflow run ${headRunId}; skipping the screenshots section.`);
    return;
  }
  const current = await fetchCurrentPullRequest(api, repository, pullNumber, headSha);
  if (current === null) {
    console.log(`PR #${pullNumber} head moved since workflow run ${headRunId}; skipping the stale screenshots section.`);
    return;
  }
  const { baseSha } = current;

  const headArtifact = selectScreenshotArtifact(await listArtifacts(api, repository, headRunId));
  if (headArtifact === null) {
    console.log(`No Cypress screenshot artifact found in workflow run ${headRunId}; writing the empty section.`);
    await upsertPullRequestBody(api, repository, pullNumber, buildMissingSection(headSha));
    await removeLegacyComment(api, repository, pullNumber);
    return;
  }

  const baseArtifact = await findBaseArtifact(api, repository, baseSha);
  const changedFiles = await listChangedFiles(api, repository, pullNumber);
  const uiChanged = hasUiChanges(changedFiles);
  const { gallery, publishFailed } = await buildGalleryWithFallback(uiChanged, () =>
    buildGallery({ api, repository, token, headRunId, headArtifact, baseArtifact, headSha }),
  );
  const section = buildSection({ baseArtifact, gallery, uiChanged, publishFailed });
  await upsertPullRequestBody(api, repository, pullNumber, section);
  await removeLegacyComment(api, repository, pullNumber);
}

async function listChangedFiles(api, repository, pullNumber) {
  const files = [];
  for (let page = 1; ; page += 1) {
    const batch = await api(`/repos/${repository}/pulls/${pullNumber}/files?per_page=100&page=${page}`);
    files.push(...batch.map((file) => file.filename));
    if (batch.length < 100) return files;
  }
}

export async function buildGalleryWithFallback(uiChanged, build) {
  if (!uiChanged) return { gallery: [], publishFailed: false };
  try {
    return { gallery: await build(), publishFailed: false };
  } catch (error) {
    console.error(`Screenshot publishing failed; writing the section without images: ${String(error.message)}`);
    return { gallery: [], publishFailed: true };
  }
}

async function buildGallery({ api, repository, token, headRunId, headArtifact, baseArtifact, headSha }) {
  if (baseArtifact === null) return [];
  await ensureAssetsBranch(api, repository);
  const root = await mkdtemp(path.join(tmpdir(), 'cypress-shots-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    downloadArtifact(repository, token, baseArtifact.runId, baseArtifact.artifact.name, beforeDir);
    downloadArtifact(repository, token, headRunId, headArtifact.name, afterDir);
    const pairs = selectTrulyChangedPairs(await describe(beforeDir), await describe(afterDir), maxPairs);
    const uploads = [];
    const backoffBudget = { remainingMs: galleryBackoffBudgetMs };
    for (const [index, pair] of pairs.entries()) {
      const beforeUrl = await publishImage(api, repository, galleryPath(headSha, index, 'before'), path.join(beforeDir, pair.path), headSha, { backoffBudget });
      const afterUrl = await publishImage(api, repository, galleryPath(headSha, index, 'after'), path.join(afterDir, pair.path), headSha, { backoffBudget });
      uploads.push({ label: shortLabel(pair.path), beforeUrl, afterUrl });
    }
    return uploads;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function galleryPath(headSha, index, side) {
  return path.posix.join('cypress-screenshots', headSha, `${index}-${side}.png`);
}

function shortLabel(repoPath) {
  const [spec, name] = repoPath.split('/');
  const title = (name ?? repoPath).replace(/\.png$/, '').replace(/^[^-]+--/, '').replace(/-/g, ' ');
  return `${spec ?? ''}: ${title}`.replace(/[\\`|<>{}\[\]\r\n]/g, ' ').slice(0, 120);
}

function downloadArtifact(repository, token, runId, name, directory) {
  execFileSync('gh', ['run', 'download', String(runId), '--repo', repository, '-n', name, '-D', directory], {
    stdio: 'inherit',
    env: { ...process.env, GH_TOKEN: token },
  });
}

async function describe(directory) {
  const entries = [];
  for (const file of await walk(directory)) {
    const contents = await readFile(file);
    const info = await stat(file);
    entries.push({
      path: path.relative(directory, file).split(path.sep).join('/'),
      contents,
      bytes: info.size,
      sha256: createHash('sha256').update(contents).digest('hex'),
    });
  }
  return entries;
}

async function walk(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await walk(full)));
    else if (entry.isFile() && entry.name.endsWith('.png')) found.push(full);
  }
  return found;
}

export async function ensureAssetsBranch(api, repository) {
  const branch = await api(`/repos/${repository}/git/ref/heads/${assetsBranch}`, { allow404: true });
  if (branch !== null) return;
  const repo = await api(`/repos/${repository}`);
  const source = await api(`/repos/${repository}/git/ref/heads/${encodeURIComponent(repo.default_branch)}`);
  await api(`/repos/${repository}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({ ref: `refs/heads/${assetsBranch}`, sha: source.object.sha }),
  });
}

const publishConflictAttempts = 6;
const publishAttempts = 3;
const publishBackoffBaseMs = 1000;
const publishBackoffCapMs = 15000;
const galleryBackoffBudgetMs = 120000;

function isPublishConflict(error) {
  return error?.status === 409 || /failed with 409\b/.test(String(error?.message));
}

export async function publishImage(api, repository, repoPath, file, headSha, { sleep = defaultSleep, random = Math.random, backoffBudget } = {}) {
  const contents = validateScreenshotBytes(await readFile(file)).toString('base64');
  let conflicts = 0;
  let failures = 0;
  for (;;) {
    const existing = await api(`/repos/${repository}/contents/${repoPath}?ref=${encodeURIComponent(assetsBranch)}`, { allow404: true });
    const body = {
      message: `chore(ci): add Cypress screenshots for ${shortSha(headSha)}`,
      content: contents,
      branch: assetsBranch,
    };
    if (existing?.sha !== undefined) body.sha = existing.sha;
    try {
      await api(`/repos/${repository}/contents/${repoPath}`, { method: 'PUT', body: JSON.stringify(body) });
      return `https://raw.githubusercontent.com/${repository}/${assetsBranch}/${repoPath}`;
    } catch (error) {
      if (isPublishConflict(error)) {
        conflicts += 1;
        if (conflicts >= publishConflictAttempts) throw error;
        const backoff = Math.min(publishBackoffBaseMs * 2 ** (conflicts - 1), publishBackoffCapMs);
        const delay = backoff + Math.floor(random() * publishBackoffBaseMs);
        if (backoffBudget !== undefined) {
          if (delay > backoffBudget.remainingMs) throw error;
          backoffBudget.remainingMs -= delay;
        }
        await sleep(delay);
      } else {
        failures += 1;
        if (failures >= publishAttempts) throw error;
      }
    }
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function findBaseArtifact(api, repository, sha) {
  const response = await api(`/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&per_page=100`);
  const successfulRuns = (response.workflow_runs ?? [])
    .filter((item) => item.head_sha === sha && item.conclusion === 'success')
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));

  for (const candidate of successfulRuns) {
    const artifact = selectScreenshotArtifact(await listArtifacts(api, repository, candidate.id));
    if (artifact !== null) return { artifact, runId: candidate.id };
  }
  return null;
}

async function listArtifacts(api, repository, runId) {
  const response = await api(`/repos/${repository}/actions/runs/${runId}/artifacts?per_page=100`);
  return response.artifacts ?? [];
}

export function mergeScreenshotSection(body, section) {
  const withoutSection = body
    .replace(new RegExp(`\\n*${sectionStart}[\\s\\S]*?${sectionEnd}\\n*`, 'g'), '\n\n')
    .replace(/^\n+/, '')
    .replace(/\s+$/, '');
  return withoutSection.length === 0 ? section : `${withoutSection}\n\n${section}`;
}

export async function upsertPullRequestBody(api, repository, number, section) {
  const pull = await api(`/repos/${repository}/pulls/${number}`);
  const current = pull.body ?? '';
  const next = mergeScreenshotSection(current, section);
  if (next === current) return;
  const fresh = await api(`/repos/${repository}/pulls/${number}`);
  if ((fresh.body ?? '') !== current) {
    console.log('PR body changed while publishing screenshots; skipping the section update to keep the author edit.');
    return;
  }
  await api(`/repos/${repository}/pulls/${number}`, {
    method: 'PATCH',
    body: JSON.stringify({ body: next }),
  });
}

export async function removeLegacyComment(api, repository, number) {
  const comments = await api(`/repos/${repository}/issues/${number}/comments?per_page=100`);
  for (const comment of comments) {
    if (comment.user?.login !== 'github-actions[bot]' || !comment.body?.includes(marker)) continue;
    try {
      await api(`/repos/${repository}/issues/comments/${comment.id}`, { method: 'DELETE' });
    } catch (error) {
      console.error(`Could not delete legacy screenshot comment ${comment.id}: ${String(error.message)}`);
    }
  }
}

export function buildMissingSection(headSha) {
  return [
    sectionStart,
    '### Screenshots (antes/depois)',
    '',
    `Sem artefato de screenshots para o head \`${shortSha(headSha)}\`; o Cypress pode ter sido pulado ou não ter gerado capturas neste run.`,
    sectionEnd,
  ].join('\n');
}

export function buildSection({ baseArtifact: before, gallery, uiChanged, publishFailed }) {
  const lines = [sectionStart, '### Screenshots (antes/depois)', ''];
  if (gallery.length > 0) {
    lines.push(`#### Telas que mudaram (${gallery.length})`, '', '| Tela | Antes | Depois |', '| --- | --- | --- |');
    for (const item of gallery) {
      const label = String(item.label).replace(/[\\`|<>{}\[\]\r\n]/g, ' ');
      lines.push(`| ${label} | <img src="${item.beforeUrl}" width="380" alt="antes"> | <img src="${item.afterUrl}" width="380" alt="depois"> |`);
    }
  } else if (publishFailed === true) {
    lines.push('Não foi possível publicar as imagens das telas que mudaram.');
  } else if (before === null) {
    lines.push('Sem capturas da base para comparar.');
  } else if (uiChanged === false) {
    lines.push('Este PR não altera arquivos de UI.');
  } else {
    lines.push('Nenhuma tela mudou.');
  }
  lines.push(sectionEnd);
  return lines.join('\n');
}

function shortSha(sha) {
  return sha.slice(0, 7);
}

export async function request(apiUrl, token, url, options = {}) {
  const response = await fetch(`${apiUrl}${url}`, {
    ...options,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
      ...options.headers,
    },
  });
  if (options.allow404 === true && response.status === 404) return null;
  if (!response.ok) {
    const error = new Error(`GitHub API ${options.method ?? 'GET'} ${url} failed with ${response.status}: ${await response.text()}`);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204 || response.status === 205) return null;
  if (typeof response.text !== 'function') return response.json();
  const text = await response.text();
  return text.trim() === '' ? null : JSON.parse(text);
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
