#!/usr/bin/env node

import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertLocalSupabaseUrl,
  createProcessRunner,
  databaseContainerName,
  hostOf,
  isLocalSupabaseUrl,
  portInUse,
  repoRootFromModule,
  resolveSupabaseInvocation,
  startAndMigrate,
} from './supabase-stack.mjs';

export const DEV_USER_EMAIL = 'dev@post-engineer.test';
export const DEV_USER_PASSWORD = 'local-dev-password';
export const S3_IMAGE = 'chrislusf/seaweedfs:3.97';
export const S3_CONTAINER = 'post-engineer-dev-s3';
export const S3_PORT = 9000;
export const S3_ACCESS_KEY = 'postengineer';
export const S3_SECRET_KEY = 'postengineer-dev-secret';
export const S3_BUCKET = 'videos';
const S3_INTERNAL_PORT = 8333;
const S3_ENDPOINT = `http://127.0.0.1:${S3_PORT}`;
const S3_CORS = '<CORSConfiguration><CORSRule><AllowedOrigin>*</AllowedOrigin><AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedHeader>content-type</AllowedHeader><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>';
const S3_ATTEMPTS = 60;
const ACCESS_UNTIL = '2999-01-01T00:00:00Z';

function majorVersion(version) {
  const cleaned = String(version).trim().replace(/^v/, '');
  const value = Number(cleaned.split('.')[0]);
  return Number.isInteger(value) ? value : null;
}

export function assertPrerequisites({ nodeVersion, pnpmVersion, dockerOk, dockerError = '' }) {
  const problems = [];
  const nodeMajor = majorVersion(nodeVersion);
  if (nodeMajor === null || nodeMajor < 20) {
    problems.push(`Node.js 20 or newer is required (found ${nodeVersion}).`);
  }
  if (pnpmVersion === null || pnpmVersion === '') {
    problems.push('pnpm 10 or newer is required but pnpm was not found on PATH.');
  } else if ((majorVersion(pnpmVersion) ?? 0) < 10) {
    problems.push(`pnpm 10 or newer is required (found ${pnpmVersion}).`);
  }
  if (!dockerOk) {
    const detail = firstLine(dockerError);
    problems.push(`Docker is required and the daemon must be running.${detail === '' ? '' : ` ${detail}`}`);
  }
  if (problems.length > 0) throw new Error(`Local setup cannot start:\n${problems.join('\n')}`);
}

export function parseEnvFile(text) {
  const values = {};
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    values[key] = parseEnvValue(line.slice(eq + 1).trim());
  }
  return values;
}

export function quoteEnv(value) {
  const escaped = String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
  return `"${escaped}"`;
}

export function generateTokenKey() {
  return randomBytes(32).toString('base64');
}

export function generateOauthPrivateKeyPem() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  if (typeof pem !== 'string' || !pem.includes('BEGIN PRIVATE KEY')) {
    throw new Error('MCP OAuth key was not a PKCS8 PEM.');
  }
  return pem;
}

export function readMcpVersion(packageJsonText) {
  const parsed = JSON.parse(packageJsonText);
  if (typeof parsed.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(parsed.version)) {
    throw new Error('apps/mcp/package.json version must be MAJOR.MINOR.PATCH.');
  }
  return parsed.version;
}

export function renderLocalEnv(fields) {
  const rows = [
    ['NEXT_PUBLIC_SUPABASE_URL', fields.apiUrl],
    ['NEXT_PUBLIC_SUPABASE_ANON_KEY', fields.anonKey],
    ['SUPABASE_SERVICE_ROLE_KEY', fields.serviceRoleKey],
    ['TOKEN_ENCRYPTION_KEY', fields.tokenKey],
    ['MCP_OAUTH_PRIVATE_KEY_PEM', fields.pem],
    ['NEXT_PUBLIC_APP_URL', 'http://localhost:3434'],
    ['MCP_RESOURCE', 'http://localhost:3434/mcp'],
    ['REQUIRED_MCP_VERSION', fields.mcpVersion],
    ['SELF_HOSTED', 'true'],
    ['NEXT_PUBLIC_PASSWORD_LOGIN', 'true'],
    ['R2_ENDPOINT', S3_ENDPOINT],
    ['R2_ACCOUNT_ID', 'local'],
    ['R2_ACCESS_KEY_ID', S3_ACCESS_KEY],
    ['R2_SECRET_ACCESS_KEY', S3_SECRET_KEY],
  ];
  return `${rows.map(([key, value]) => `${key}=${quoteEnv(value)}`).join('\n')}\n`;
}

export function writePrivateFile(filePath, contents) {
  try {
    writeFileSync(filePath, contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') throw new Error(`Refusing to overwrite ${filePath}.`);
    throw error;
  }
  chmodSync(filePath, 0o600);
}

export async function applySelfHostedSql(deps) {
  if (!deps.exists(deps.sqlPath)) return false;
  const container = databaseContainerName(deps.projectId);
  const sql = deps.readText(deps.sqlPath);
  await deps.run('docker', [
    'exec', '-i', container,
    'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', '-',
  ], { input: sql });
  return true;
}

export async function ensureS3(deps) {
  const state = await deps.containerState(S3_CONTAINER);
  if (state !== 'running' && await deps.portInUse(S3_PORT)) {
    throw new Error(
      `Port ${S3_PORT} is already in use, so local storage cannot bind 127.0.0.1:${S3_PORT}. Free the port and run pnpm dev:setup again. This setup does not stop or remove containers.`,
    );
  }
  if (state === 'missing') {
    await deps.run('docker', [
      'run', '-d',
      '--name', S3_CONTAINER,
      '-p', `127.0.0.1:${S3_PORT}:${S3_INTERNAL_PORT}`,
      '-e', `AWS_ACCESS_KEY_ID=${S3_ACCESS_KEY}`,
      '-e', `AWS_SECRET_ACCESS_KEY=${S3_SECRET_KEY}`,
      S3_IMAGE,
      'server', '-s3', '-dir=/data', '-ip.bind=0.0.0.0',
    ]);
  } else if (state === 'stopped') {
    await deps.run('docker', ['start', S3_CONTAINER]);
  }
  await ensureBucket(deps);
}

async function ensureBucket(deps) {
  const bucketUrl = `${S3_ENDPOINT}/${S3_BUCKET}`;
  await retry(deps, async () => {
    const created = await deps.s3Fetch(bucketUrl, { method: 'PUT' });
    if (!created.ok && created.status !== 409) throw new Error(`create bucket returned HTTP ${created.status}`);
  });
  const cors = await deps.s3Fetch(`${bucketUrl}?cors`, {
    method: 'PUT',
    body: S3_CORS,
    headers: { 'content-md5': createHash('md5').update(S3_CORS).digest('base64') },
  });
  if (!cors.ok) throw new Error(`Could not set CORS on the local bucket (HTTP ${cors.status}).`);
}

async function retry(deps, operation) {
  let lastError = 'no response';
  for (let attempt = 0; attempt < S3_ATTEMPTS; attempt += 1) {
    try {
      await operation();
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await deps.sleep(1000);
  }
  throw new Error(`Local storage did not become ready on ${S3_ENDPOINT} (${lastError}).`);
}

async function createS3Fetch(repoRoot) {
  const require = createRequire(path.join(repoRoot, 'apps/web/package.json'));
  const { AwsClient } = await import(pathToFileURL(require.resolve('aws4fetch')).href);
  const client = new AwsClient({
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET_KEY,
    service: 's3',
    region: 'auto',
    retries: 0,
  });
  return (url, options) => client.fetch(url, options);
}

export async function ensureDevUser(deps) {
  assertLocalSupabaseUrl(deps.url);
  const base = deps.url.replace(/\/+$/, '');
  const headers = {
    apikey: deps.serviceKey,
    Authorization: `Bearer ${deps.serviceKey}`,
    'Content-Type': 'application/json',
  };
  const created = await deps.fetch(`${base}/auth/v1/admin/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email: DEV_USER_EMAIL,
      password: DEV_USER_PASSWORD,
      email_confirm: true,
      user_metadata: { onboarding_wizard_seen: true },
    }),
    redirect: 'error',
  });
  let userId = created.ok ? userIdFromBody(await created.json()) : null;
  if (userId === null) {
    userId = await findDevUser(deps, base, headers, created.status);
    const updated = await deps.fetch(`${base}/auth/v1/admin/users/${userId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        password: DEV_USER_PASSWORD,
        email_confirm: true,
        user_metadata: { onboarding_wizard_seen: true },
      }),
      redirect: 'error',
    });
    if (!updated.ok) throw new Error(`Could not update the local dev user (${updated.status}).`);
  }
  const profile = await deps.fetch(`${base}/rest/v1/user_profiles`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ id: userId, access_until: ACCESS_UNTIL, subscription_status: 'beta' }),
    redirect: 'error',
  });
  if (!profile.ok) throw new Error(`Could not save the local dev profile (${profile.status}).`);
  return { email: DEV_USER_EMAIL, password: DEV_USER_PASSWORD };
}

export async function runSetup(deps) {
  const existing = deps.exists(deps.envPath) ? deps.readFile(deps.envPath) : null;
  if (existing !== null) {
    const current = parseEnvFile(existing).NEXT_PUBLIC_SUPABASE_URL ?? '';
    if (current !== '' && !isLocalSupabaseUrl(current)) {
      return {
        ok: false,
        message: `apps/web/.env points at ${hostOf(current)}, which is not local Supabase. Nothing was started, migrated, or seeded. Move apps/web/.env aside and run pnpm dev:setup again.`,
      };
    }
  }
  assertPrerequisites(await deps.loadPrereqs());
  const invocation = await resolveSupabaseInvocation(deps.run);
  const runSupabase = (args, options) => deps.run(invocation.command, [...invocation.prefix, ...args], options);
  const status = await startAndMigrate({
    runSupabase,
    readText: deps.readFile,
    configPath: deps.configPath,
    cypressDir: deps.cypressDir,
    repoRoot: deps.repoRoot,
    portInUse: deps.portInUse,
  });
  const appliedSql = await applySelfHostedSql({
    exists: deps.exists,
    readText: deps.readFile,
    sqlPath: deps.sqlPath,
    projectId: status.projectId,
    run: deps.run,
  });
  await ensureS3(deps);
  const wroteEnv = existing === null;
  if (wroteEnv) {
    deps.writePrivateFile(deps.envPath, renderLocalEnv({
      apiUrl: status.apiUrl,
      anonKey: status.anonKey,
      serviceRoleKey: status.serviceRoleKey,
      tokenKey: deps.generateTokenKey(),
      pem: deps.generateOauthPrivateKeyPem(),
      mcpVersion: readMcpVersion(deps.readFile(deps.mcpPackagePath)),
    }));
  }
  await ensureDevUser({ fetch: deps.fetch, url: status.apiUrl, serviceKey: status.serviceRoleKey });
  return { ok: true, message: successMessage({ wroteEnv, appliedSql }) };
}

function successMessage({ wroteEnv, appliedSql }) {
  const envLine = wroteEnv
    ? 'Wrote apps/web/.env with mode 0600.'
    : 'Left existing apps/web/.env unchanged. Move it aside and run pnpm dev:setup again to regenerate it.';
  const sqlLine = appliedSql
    ? 'Applied supabase/self-hosted.sql to the local database container.'
    : 'supabase/self-hosted.sql is absent, so no entitlement SQL was applied.';
  return [
    'Local Supabase is up and migrations are applied.',
    sqlLine,
    `Local S3 storage is listening on 127.0.0.1:${S3_PORT} with bucket ${S3_BUCKET}.`,
    envLine,
    'Dashboard: http://localhost:3434',
    `Local email: ${DEV_USER_EMAIL}`,
    `Local password: ${DEV_USER_PASSWORD}`,
  ].join('\n');
}

function parseEnvValue(value) {
  if (value.startsWith('"')) return unescapeDoubleQuoted(value);
  if (value.startsWith("'")) {
    const end = value.indexOf("'", 1);
    return end === -1 ? value.slice(1) : value.slice(1, end);
  }
  const comment = value.search(/\s#/);
  return comment === -1 ? value : value.slice(0, comment).trim();
}

function unescapeDoubleQuoted(value) {
  let out = '';
  for (let i = 1; i < value.length; i += 1) {
    if (value[i] === '\\' && i + 1 < value.length) {
      const ch = value[i + 1];
      out += ch === 'n' ? '\n' : ch;
      i += 1;
      continue;
    }
    if (value[i] === '"') return out;
    out += value[i];
  }
  return out;
}

async function findDevUser(deps, base, headers, status) {
  const listed = await deps.fetch(`${base}/auth/v1/admin/users?filter=${encodeURIComponent(DEV_USER_EMAIL)}`, {
    headers,
    redirect: 'error',
  });
  if (!listed.ok) throw new Error(`Could not create or find the local dev user (${status}).`);
  const userId = userIdFromList(await listed.json(), DEV_USER_EMAIL);
  if (userId === null) throw new Error(`Could not create or find the local dev user (${status}).`);
  return userId;
}

function userIdFromBody(body) {
  if (typeof body?.id === 'string' && body.id !== '') return body.id;
  if (typeof body?.user?.id === 'string' && body.user.id !== '') return body.user.id;
  return null;
}

function userIdFromList(body, email) {
  const users = Array.isArray(body) ? body : body?.users;
  if (!Array.isArray(users)) return null;
  const found = users.find((user) => user?.email === email && typeof user.id === 'string' && user.id !== '');
  return found?.id ?? null;
}

function firstLine(text) {
  return text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? '';
}

async function loadPrereqs(run) {
  let pnpmVersion = null;
  try {
    pnpmVersion = firstLine(await run('pnpm', ['--version']));
  } catch {
    pnpmVersion = null;
  }
  try {
    await run('docker', ['info']);
    return { nodeVersion: process.versions.node, pnpmVersion, dockerOk: true, dockerError: '' };
  } catch (error) {
    const dockerError = error instanceof Error ? error.message : String(error);
    return { nodeVersion: process.versions.node, pnpmVersion, dockerOk: false, dockerError };
  }
}

async function containerState(run, name) {
  try {
    const output = await run('docker', ['inspect', '-f', '{{.State.Running}}', name]);
    return output.trim() === 'true' ? 'running' : 'stopped';
  } catch {
    return 'missing';
  }
}

function realDeps() {
  const repoRoot = repoRootFromModule(import.meta.url);
  const run = createProcessRunner();
  return {
    repoRoot,
    configPath: path.join(repoRoot, 'apps/web/cypress/supabase/config.toml'),
    cypressDir: path.join(repoRoot, 'apps/web/cypress'),
    envPath: path.join(repoRoot, 'apps/web/.env'),
    sqlPath: path.join(repoRoot, 'supabase/self-hosted.sql'),
    mcpPackagePath: path.join(repoRoot, 'apps/mcp/package.json'),
    run,
    exists: existsSync,
    readFile: (file) => readFileSync(file, 'utf8'),
    writePrivateFile,
    portInUse,
    loadPrereqs: () => loadPrereqs(run),
    containerState: (name) => containerState(run, name),
    sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    s3Fetch: async (url, options) => (await createS3Fetch(repoRoot))(url, options),
    fetch: globalThis.fetch,
    generateTokenKey,
    generateOauthPrivateKeyPem,
  };
}

function isDirectRun() {
  return process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isDirectRun()) {
  runSetup(realDeps()).then(
    (result) => {
      const write = result.ok ? console.log : console.error;
      write(result.message);
      process.exit(result.ok ? 0 : 1);
    },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
