#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SUPABASE_VERSION = '2.119.0';
export const EXCLUDED_SERVICES = 'realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';

const STATUS_KEYS = ['API_URL', 'ANON_KEY', 'SERVICE_ROLE_KEY'];

export function repoRootFromModule(moduleUrl) {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '../..');
}

function supabaseCandidates(version = SUPABASE_VERSION) {
  return [
    { command: 'pnpm', prefix: ['dlx', `supabase@${version}`] },
    { command: 'npx', prefix: ['--yes', `supabase@${version}`] },
  ];
}

export function outputHasExactVersion(output, version) {
  const first = output.split('\n').map((line) => line.trim()).find((line) => line !== '');
  return first === version || first === `v${version}`;
}

export function parseSupabaseConfig(text) {
  const project = /^project_id\s*=\s*"([^"]+)"/m.exec(text);
  const apiPort = portInSection(text, 'api');
  const dbPort = portInSection(text, 'db');
  if (project === null || apiPort === null || dbPort === null) {
    throw new Error('apps/web/cypress/supabase/config.toml is missing project_id, [api] port, or [db] port.');
  }
  return { projectId: project[1], apiPort, dbPort };
}

export function localDbUrl(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid local Postgres port ${String(port)}.`);
  }
  return `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
}

export function databaseContainerName(projectId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(projectId)) {
    throw new Error(`Unexpected Supabase project id ${projectId}.`);
  }
  return `supabase_db_${projectId}`;
}

export function parseStatusEnv(text) {
  const read = (name) => {
    const match = new RegExp(`^${name}="([^"]*)"$`, 'm').exec(text);
    if (match === null || match[1] === '') throw new Error(`supabase status did not report ${name}`);
    return match[1];
  };
  const [apiUrl, anonKey, serviceRoleKey] = STATUS_KEYS.map(read);
  return { apiUrl, anonKey, serviceRoleKey };
}

export function isLocalSupabaseUrl(url) {
  if (typeof url !== 'string') return false;
  if (!url.startsWith('http://127.0.0.1:') && !url.startsWith('http://localhost:')) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' && parsed.port !== '' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  } catch {
    return false;
  }
}

export function assertLocalSupabaseUrl(url) {
  if (isLocalSupabaseUrl(url)) return;
  throw new Error(`Refusing to touch a non-local Supabase (${hostOf(url)}).`);
}

export function hostOf(url) {
  try {
    const host = new URL(url).host;
    return host || 'unrecognized URL';
  } catch {
    return 'unrecognized URL';
  }
}

export function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const finish = (used) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(used);
    };
    socket.setTimeout(300);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

export function createProcessRunner() {
  return (cmd, args, options = {}) => new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: options.cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      fail(error.code === 'ENOENT' ? new Error(`${cmd} was not found on PATH.`) : error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        const detail = stderr.trim() === '' ? 'no error output' : clip(stderr);
        reject(new Error(`${cmd} failed (${String(code)}): ${detail}`));
        return;
      }
      resolve(stdout);
    });
    child.stdin.end(options.input ?? '');
  });
}

async function assertSupabaseVersion(run, candidate, version = SUPABASE_VERSION) {
  const output = await run(candidate.command, [...candidate.prefix, '--version']);
  if (!outputHasExactVersion(output, version)) {
    throw new Error(`Supabase CLI ${version} is required. This command printed: ${firstLine(output) || 'nothing'}`);
  }
}

export async function resolveSupabaseInvocation(run, version = SUPABASE_VERSION) {
  const failures = [];
  for (const candidate of supabaseCandidates(version)) {
    const label = `${candidate.command} ${candidate.prefix.join(' ')} --version`;
    try {
      const output = await run(candidate.command, [...candidate.prefix, '--version']);
      if (outputHasExactVersion(output, version)) return candidate;
      failures.push(`${label} printed ${firstLine(output) || 'nothing'}`);
    } catch (error) {
      failures.push(`${label} failed: ${firstLine(error instanceof Error ? error.message : String(error))}`);
    }
  }
  throw new Error(
    `Could not run Supabase CLI ${version}. pnpm 10 blocks dependency build scripts, so the chosen command must actually print ${version}.\n${failures.join('\n')}`,
  );
}

export async function startAndMigrate(deps) {
  const config = parseSupabaseConfig(deps.readText(deps.configPath));
  let status = await readStatus(deps);
  if (status === null) {
    await assertPortsFree(deps, config);
    await deps.runSupabase(['start', '--workdir', deps.cypressDir, '-x', EXCLUDED_SERVICES]);
    try {
      status = await requireStatus(deps);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`supabase status did not report the local API after start: ${detail}`);
    }
  }
  assertLocalSupabaseUrl(status.apiUrl);
  await deps.runSupabase(
    ['db', 'push', '--yes', '--db-url', localDbUrl(config.dbPort)],
    { cwd: deps.repoRoot },
  );
  return { ...status, projectId: config.projectId, dbPort: config.dbPort };
}

export async function runCiSupabase(deps) {
  const candidate = { command: 'supabase', prefix: [] };
  try {
    await assertSupabaseVersion(deps.run, candidate);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${detail}\nThis entrypoint expects Supabase CLI ${SUPABASE_VERSION} on PATH, which CI installs. Local setup is pnpm dev:setup.`);
  }
  const runSupabase = (args, options) => deps.run(candidate.command, [...candidate.prefix, ...args], options);
  await startAndMigrate({ ...deps, runSupabase });
}

function portInSection(text, section) {
  const body = new RegExp(`\\[${section}\\]\\r?\\n([^\\[]*)`).exec(text);
  if (body === null) return null;
  const line = /^port\s*=\s*(\d+)\s*$/m.exec(body[1]);
  if (line === null) return null;
  const port = Number(line[1]);
  return Number.isInteger(port) ? port : null;
}

async function readStatus(deps) {
  try {
    return await requireStatus(deps);
  } catch {
    return null;
  }
}

function requireStatus(deps) {
  return deps.runSupabase(['status', '-o', 'env', '--workdir', deps.cypressDir]).then(parseStatusEnv);
}

async function assertPortsFree(deps, config) {
  const watched = [
    { port: config.apiPort, name: 'Supabase API' },
    { port: config.dbPort, name: 'Supabase Postgres' },
  ];
  const busy = [];
  for (const entry of watched) {
    if (await deps.portInUse(entry.port)) busy.push(`${entry.port} (${entry.name})`);
  }
  if (busy.length === 0) return;
  throw new Error(
    `Local Supabase cannot start because these ports are already in use: ${busy.join(', ')}. They are set in apps/web/cypress/supabase/config.toml. Free them and run the command again. This setup does not stop or remove containers.`,
  );
}

function firstLine(text) {
  return text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? '';
}

function clip(text) {
  const trimmed = text.trim();
  return trimmed.length <= 500 ? trimmed : trimmed.slice(-500);
}

function isDirectRun() {
  return process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isDirectRun()) {
  const repoRoot = repoRootFromModule(import.meta.url);
  runCiSupabase({
    run: createProcessRunner(),
    readText: (file) => readFileSync(file, 'utf8'),
    configPath: path.join(repoRoot, 'apps/web/cypress/supabase/config.toml'),
    cypressDir: path.join(repoRoot, 'apps/web/cypress'),
    repoRoot,
    portInUse,
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
