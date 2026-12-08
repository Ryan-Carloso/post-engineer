import { createPrivateKey } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
  DEV_USER_EMAIL,
  DEV_USER_PASSWORD,
  S3_ACCESS_KEY,
  S3_BUCKET,
  S3_CONTAINER,
  S3_IMAGE,
  S3_PORT,
  S3_SECRET_KEY,
  applySelfHostedSql,
  assertPrerequisites,
  ensureDevUser,
  ensureS3,
  generateOauthPrivateKeyPem,
  generateTokenKey,
  parseEnvFile,
  quoteEnv,
  readMcpVersion,
  renderLocalEnv,
  runSetup,
  writePrivateFile,
} from './setup.mjs';
import {
  EXCLUDED_SERVICES,
  SUPABASE_VERSION,
  assertLocalSupabaseUrl,
  createProcessRunner,
  databaseContainerName,
  isLocalSupabaseUrl,
  localDbUrl,
  outputHasExactVersion,
  parseStatusEnv,
  parseSupabaseConfig,
  portInUse,
  repoRootFromModule,
  resolveSupabaseInvocation,
  runCiSupabase,
  startAndMigrate,
} from './supabase-stack.mjs';

const root = repoRootFromModule(import.meta.url);
const CONFIG = [
  'project_id = "post-engineer-e2e"',
  '',
  '[api]',
  'enabled = true',
  'port = 54321',
  '',
  '[db]',
  'port = 54322',
  'shadow_port = 54320',
  'major_version = 17',
  '',
  '[db.pooler]',
  'enabled = false',
  'port = 54329',
  '',
].join('\n');

const EXAMPLE_KEYS = [
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'API_KEY',
  'GOOGLE_REDIRECT_URI', 'GOOGLE_REDIRECT_URI_LOCAL',
  'INSTAGRAM_CLIENT_ID', 'INSTAGRAM_CLIENT_SECRET', 'INSTAGRAM_REDIRECT_URI', 'INSTAGRAM_REDIRECT_URI_LOCAL',
  'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'STRIPE_SECRET_KEY',
  'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT',
  'TOKEN_ENCRYPTION_KEY', 'NEXT_PUBLIC_APP_URL', 'MCP_RESOURCE', 'REQUIRED_MCP_VERSION',
  'SELF_HOSTED', 'NEXT_PUBLIC_PASSWORD_LOGIN', 'NEXT_PUBLIC_AUTH_RELAY_URL',
  'SCHEDULER_ENABLED',
  'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REDIRECT_URI', 'LINKEDIN_REDIRECT_URI_LOCAL',
  'THREADS_CLIENT_ID', 'THREADS_CLIENT_SECRET', 'THREADS_REDIRECT_URI', 'THREADS_REDIRECT_URI_LOCAL',
  'FACEBOOK_CLIENT_ID', 'FACEBOOK_CLIENT_SECRET', 'FACEBOOK_REDIRECT_URI', 'FACEBOOK_REDIRECT_URI_LOCAL',
  'PINTEREST_CLIENT_ID', 'PINTEREST_CLIENT_SECRET', 'PINTEREST_REDIRECT_URI', 'PINTEREST_REDIRECT_URI_LOCAL',
  'FANVUE_CLIENT_ID', 'FANVUE_CLIENT_SECRET', 'FANVUE_REDIRECT_URI', 'FANVUE_REDIRECT_URI_LOCAL',
  'NEXT_PUBLIC_POSTHOG_KEY', 'NEXT_PUBLIC_POSTHOG_HOST', 'POSTHOG_API_KEY',
  'NEXT_PUBLIC_POSTHOG_SEND_IN_DEVELOPMENT',
  'MCP_OAUTH_PRIVATE_KEY_PEM',
  'E2E_TEST_EMAIL', 'E2E_TEST_PASSWORD',
  'RESEND_API_KEY', 'ACCOUNT_BREAK_FROM',
];

function statusEnv(url = 'http://127.0.0.1:54321') {
  return `API_URL="${url}"\nANON_KEY="anon-key"\nSERVICE_ROLE_KEY="service-key"\nDB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"\n`;
}

function commandKind(args) {
  if (args.at(-1) === '--version') return 'version';
  if (args.includes('status') && args.includes('-o')) return 'status';
  if (args.includes('start') && args.includes('-x')) return 'start';
  if (args.includes('push')) return 'push';
  return args[0];
}

function stackRunner({ failFirstStatus = false, statusText = statusEnv() } = {}) {
  const calls = [];
  let statusCalls = 0;
  const run = async (cmd, args, options = {}) => {
    calls.push({ cmd, args: [...args], cwd: options.cwd, input: options.input });
    const kind = commandKind(args);
    if (kind === 'version') return `${SUPABASE_VERSION}\n`;
    if (kind === 'status') {
      statusCalls += 1;
      if (failFirstStatus && statusCalls === 1) throw new Error('supabase start is not running');
      return statusText;
    }
    if (kind === 'start' || kind === 'push') return '';
    throw new Error(`unexpected ${cmd} ${args.join(' ')}`);
  };
  return { calls, run };
}

function stackDeps(runner, extras = {}) {
  return {
    run: runner.run,
    runSupabase: (args, options) => runner.run('supabase', args, options),
    readText: () => CONFIG,
    configPath: '/repo/apps/web/cypress/supabase/config.toml',
    cypressDir: '/repo/apps/web/cypress',
    repoRoot: '/repo',
    portInUse: async () => false,
    ...extras,
  };
}

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('local Supabase URL guard', () => {
  it('accepts only http on localhost or 127.0.0.1 with a port', () => {
    assert.equal(isLocalSupabaseUrl('http://127.0.0.1:54321'), true);
    assert.equal(isLocalSupabaseUrl('http://localhost:54321'), true);
    for (const url of [
      'https://127.0.0.1:54321',
      'http://127.0.0.1',
      'http://localhost',
      'http://127.0.0.1.evil:54321',
      'http://localhost.evil:54321',
      'https://abc.supabase.co',
      'http://127.0.0.1:54321@evil.com',
      'http://user:secret@127.0.0.1:54321',
    ]) {
      assert.equal(isLocalSupabaseUrl(url), false, url);
    }
  });

  it('refuses a non-local URL without repeating embedded secrets', () => {
    assert.doesNotThrow(() => assertLocalSupabaseUrl('http://localhost:54321'));
    assert.throws(
      () => assertLocalSupabaseUrl('https://user:secret@abc.supabase.co'),
      (error) => error.message.includes('abc.supabase.co') && !error.message.includes('secret'),
    );
  });
});

describe('Supabase config and status', () => {
  it('reads the API and database ports, not the pooler port', () => {
    assert.deepEqual(parseSupabaseConfig(CONFIG), { projectId: 'post-engineer-e2e', apiPort: 54321, dbPort: 54322 });
    assert.equal(localDbUrl(54322), 'postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable');
    assert.equal(databaseContainerName('post-engineer-e2e'), 'supabase_db_post-engineer-e2e');
    assert.throws(() => databaseContainerName('../postgres'), /Unexpected Supabase project id/);
  });

  it('matches the Cypress Supabase config and the pinned CLI', () => {
    const real = parseSupabaseConfig(readFileSync(path.join(root, 'apps/web/cypress/supabase/config.toml'), 'utf8'));
    assert.deepEqual(real, { projectId: 'post-engineer-e2e', apiPort: 54321, dbPort: 54322 });
    assert.equal(SUPABASE_VERSION, '2.119.0');
    assert.equal(EXCLUDED_SERVICES, 'realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor');
    assert.equal(repoRootFromModule(import.meta.url), root);
  });

  it('parses status env without putting a missing key value into the error', () => {
    const parsed = parseStatusEnv(statusEnv());
    assert.equal(parsed.apiUrl, 'http://127.0.0.1:54321');
    assert.equal(parsed.serviceRoleKey, 'service-key');
    assert.throws(
      () => parseStatusEnv('API_URL="http://127.0.0.1:54321"\nANON_KEY="anon-secret"\n'),
      (error) => error.message === 'supabase status did not report SERVICE_ROLE_KEY' && !error.message.includes('anon-secret'),
    );
  });

  it('accepts the version only on the first output line', () => {
    assert.equal(outputHasExactVersion(`2.119.0\nA new version is available: v3.5.0 (currently installed v2.119.0)\n`, '2.119.0'), true);
    assert.equal(outputHasExactVersion('v2.119.0\n', '2.119.0'), true);
    assert.equal(outputHasExactVersion('3.5.0\ncurrently installed v2.119.0\n', '2.119.0'), false);
  });
});

describe('Supabase CLI invocation', () => {
  it('keeps pnpm dlx when that command prints the pinned version', async () => {
    const seen = [];
    const chosen = await resolveSupabaseInvocation(async (cmd, args) => {
      seen.push(`${cmd} ${args.join(' ')}`);
      return '2.119.0\n';
    });
    assert.deepEqual(chosen, { command: 'pnpm', prefix: ['dlx', 'supabase@2.119.0'] });
    assert.deepEqual(seen, ['pnpm dlx supabase@2.119.0 --version']);
  });

  it('falls back to npx when pnpm dlx cannot run the CLI', async () => {
    const chosen = await resolveSupabaseInvocation(async (cmd) => {
      if (cmd === 'pnpm') throw new Error('ignored build scripts');
      return '2.119.0\n';
    });
    assert.deepEqual(chosen, { command: 'npx', prefix: ['--yes', 'supabase@2.119.0'] });
  });

  it('explains a version probe that never prints 2.119.0', async () => {
    await assert.rejects(
      () => resolveSupabaseInvocation(async () => '1.0.0\n'),
      (error) => error.message.includes('pnpm 10 blocks dependency build scripts') && error.message.includes('pnpm dlx') && error.message.includes('npx'),
    );
  });
});

describe('start and migrate', () => {
  it('starts a stopped stack, then pushes migrations to the local database', async () => {
    const runner = stackRunner({ failFirstStatus: true });
    const checked = [];
    const status = await startAndMigrate(stackDeps(runner, {
      portInUse: async (port) => {
        checked.push(port);
        return false;
      },
    }));
    assert.deepEqual(checked, [54321, 54322]);
    assert.equal(status.projectId, 'post-engineer-e2e');
    const kinds = runner.calls.map((call) => commandKind(call.args));
    assert.deepEqual(kinds, ['status', 'start', 'status', 'push']);
    const start = runner.calls[1];
    assert.deepEqual(start.args.slice(0, 4), ['start', '--workdir', '/repo/apps/web/cypress', '-x']);
    assert.equal(start.args[4], EXCLUDED_SERVICES);
    const push = runner.calls[3];
    assert.deepEqual(push.args, ['db', 'push', '--yes', '--db-url', localDbUrl(54322)]);
    assert.equal(push.cwd, '/repo');
  });

  it('migrates an already running stack without starting it again', async () => {
    const runner = stackRunner();
    await startAndMigrate(stackDeps(runner, {
      portInUse: async () => { throw new Error('ports must not be checked'); },
    }));
    assert.deepEqual(runner.calls.map((call) => commandKind(call.args)), ['status', 'push']);
  });

  it('stops before start when a published port is taken', async () => {
    const runner = stackRunner({ failFirstStatus: true });
    await assert.rejects(
      () => startAndMigrate(stackDeps(runner, { portInUse: async (port) => port === 54322 })),
      /54322 \(Supabase Postgres\)[\s\S]*does not stop or remove containers/,
    );
    assert.deepEqual(runner.calls.map((call) => commandKind(call.args)), ['status']);
  });

  it('does not push or seed when status returns a hosted URL', async () => {
    const runner = stackRunner({ statusText: statusEnv('https://user:secret@abc.supabase.co') });
    await assert.rejects(
      () => startAndMigrate(stackDeps(runner)),
      (error) => error.message.includes('abc.supabase.co') && !error.message.includes('secret'),
    );
    assert.deepEqual(runner.calls.map((call) => commandKind(call.args)), ['status']);
  });
});

describe('CI entrypoint', () => {
  it('uses the PATH supabase binary and does not write a dev env', async () => {
    const runner = stackRunner({ failFirstStatus: true });
    await runCiSupabase({
      ...stackDeps(runner),
      run: runner.run,
    });
    assert.equal(runner.calls[0].cmd, 'supabase');
    assert.deepEqual(runner.calls[0].args, ['--version']);
    assert.equal(runner.calls.some((call) => call.args.join(' ').includes('SELF_HOSTED')), false);
    assert.equal(runner.calls.some((call) => call.cmd === 'docker'), false);
  });

  it('names pnpm dev:setup when the CI binary is the wrong version', async () => {
    await assert.rejects(
      () => runCiSupabase({
        run: async () => '9.9.9\n',
        readText: () => CONFIG,
        configPath: 'config',
        cypressDir: '/cypress',
        repoRoot: '/repo',
        portInUse: async () => false,
      }),
      /pnpm dev:setup/,
    );
  });
});

describe('prerequisites', () => {
  it('names every missing tool', () => {
    assert.throws(
      () => assertPrerequisites({ nodeVersion: '18.19.0', pnpmVersion: '9.0.0', dockerOk: false, dockerError: 'Cannot connect' }),
      (error) => error.message.includes('Node.js 20') && error.message.includes('18.19.0')
        && error.message.includes('pnpm 10') && error.message.includes('9.0.0')
        && error.message.includes('Docker is required') && error.message.includes('Cannot connect'),
    );
  });

  it('accepts a v-prefixed Node 20 and pnpm 10 when Docker answers', () => {
    assert.doesNotThrow(() => assertPrerequisites({ nodeVersion: 'v20.10.0', pnpmVersion: '10.22.0', dockerOk: true }));
  });

  it('reports a missing pnpm binary', () => {
    assert.throws(
      () => assertPrerequisites({ nodeVersion: '20.10.0', pnpmVersion: null, dockerOk: true }),
      /pnpm was not found/,
    );
  });
});

describe('env file', () => {
  it('strips quotes and inline comments before the local-url check', () => {
    const parsed = parseEnvFile([
      'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 # local',
      'QUOTED="https://user:secret@abc.supabase.co" # hosted',
      'EMPTY=',
    ].join('\n'));
    assert.equal(parsed.NEXT_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:54321');
    assert.equal(parsed.QUOTED, 'https://user:secret@abc.supabase.co');
    assert.equal(isLocalSupabaseUrl(parsed.NEXT_PUBLIC_SUPABASE_URL), true);
    assert.equal(isLocalSupabaseUrl(parsed.QUOTED), false);
  });

  it('writes a P-256 PKCS8 key as \\n escapes and a 32-byte token key', () => {
    const pem = generateOauthPrivateKeyPem();
    const tokenKey = generateTokenKey();
    const rendered = renderLocalEnv({
      apiUrl: 'http://127.0.0.1:54321',
      anonKey: 'anon-key',
      serviceRoleKey: 'service-key',
      tokenKey,
      pem,
      mcpVersion: '1.52.0',
    });
    const values = parseEnvFile(rendered);
    assert.equal(values.NEXT_PUBLIC_APP_URL, 'http://localhost:3434');
    assert.equal(values.MCP_RESOURCE, 'http://localhost:3434/mcp');
    assert.equal(values.REQUIRED_MCP_VERSION, '1.52.0');
    assert.equal(values.SELF_HOSTED, 'true');
    assert.equal(values.NEXT_PUBLIC_PASSWORD_LOGIN, 'true');
    assert.equal(values.R2_ENDPOINT, 'http://127.0.0.1:9000');
    assert.equal(values.R2_ACCOUNT_ID, 'local');
    assert.equal(values.R2_ACCESS_KEY_ID, S3_ACCESS_KEY);
    assert.equal(values.R2_SECRET_ACCESS_KEY, S3_SECRET_KEY);
    assert.equal(Buffer.from(values.TOKEN_ENCRYPTION_KEY, 'base64').length, 32);
    const pemLine = rendered.split('\n').find((line) => line.startsWith('MCP_OAUTH_PRIVATE_KEY_PEM='));
    const quoted = pemLine.slice('MCP_OAUTH_PRIVATE_KEY_PEM='.length);
    assert.equal(quoted, quoteEnv(pem));
    assert.equal(quoted.includes('\n'), false);
    const inner = quoted.slice(1, -1);
    const appRestored = inner.replace(/\\n/g, '\n');
    for (const restored of [appRestored, values.MCP_OAUTH_PRIVATE_KEY_PEM]) {
      const key = createPrivateKey(restored);
      assert.equal(key.asymmetricKeyType, 'ec');
      assert.equal(key.asymmetricKeyDetails.namedCurve, 'prime256v1');
      assert.match(key.export({ type: 'pkcs8', format: 'pem' }), /BEGIN PRIVATE KEY/);
    }
  });

  it('writes mode 0600 and refuses to overwrite', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-env-'));
    try {
      const file = path.join(dir, '.env');
      writePrivateFile(file, 'A=1\n');
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.throws(() => writePrivateFile(file, 'A=2\n'), /Refusing to overwrite/);
      assert.equal(readFileSync(file, 'utf8'), 'A=1\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the MCP package version', () => {
    const version = readMcpVersion(readFileSync(path.join(root, 'apps/mcp/package.json'), 'utf8'));
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.throws(() => readMcpVersion('{"version":"latest"}'), /MAJOR.MINOR.PATCH/);
  });
});

describe('self-hosted SQL and local storage', () => {
  it('applies SQL only through the local database container', async () => {
    const calls = [];
    const applied = await applySelfHostedSql({
      exists: () => true,
      readText: () => 'select 1;\n',
      sqlPath: '/repo/supabase/self-hosted.sql',
      projectId: 'post-engineer-e2e',
      run: async (cmd, args, options) => {
        calls.push({ cmd, args, input: options.input });
      },
    });
    assert.equal(applied, true);
    assert.equal(calls[0].cmd, 'docker');
    assert.deepEqual(calls[0].args.slice(0, 4), ['exec', '-i', 'supabase_db_post-engineer-e2e', 'psql']);
    assert.equal(calls[0].input, 'select 1;\n');
    const skipped = await applySelfHostedSql({
      exists: () => false,
      sqlPath: '/missing.sql',
      projectId: 'post-engineer-e2e',
      run: async () => { throw new Error('docker should not run'); },
    });
    assert.equal(skipped, false);
    await assert.rejects(
      () => applySelfHostedSql({ exists: () => true, projectId: 'a/b', run: async () => { throw new Error('no'); } }),
      /Unexpected Supabase project id/,
    );
  });

  const s3Deps = (overrides = {}) => ({
    containerState: async () => 'missing',
    portInUse: async () => false,
    sleep: async () => {},
    run: async () => {},
    s3Fetch: async () => ({ ok: true, status: 200 }),
    ...overrides,
  });

  it('starts local S3 on 127.0.0.1 and creates the videos bucket with CORS', async () => {
    const calls = [];
    const requests = [];
    await ensureS3(s3Deps({
      run: async (cmd, args) => { calls.push([cmd, ...args]); },
      s3Fetch: async (url, options) => { requests.push({ url, options }); return { ok: true, status: 200 }; },
    }));
    assert.equal(calls.length, 1);
    const server = calls[0];
    assert.equal(server[0], 'docker');
    assert.equal(server.includes(`127.0.0.1:${S3_PORT}:8333`), true);
    assert.equal(server.includes(S3_CONTAINER), true);
    assert.equal(server.includes(S3_IMAGE), true);
    assert.equal(server.includes('--rm'), false);
    assert.equal(server.includes(`AWS_ACCESS_KEY_ID=${S3_ACCESS_KEY}`), true);
    assert.deepEqual(requests.map((request) => request.url), [
      `http://127.0.0.1:${S3_PORT}/${S3_BUCKET}`,
      `http://127.0.0.1:${S3_PORT}/${S3_BUCKET}?cors`,
    ]);
    assert.match(requests[1].options.body, /<AllowedMethod>PUT<\/AllowedMethod>/);
    assert.ok(requests[1].options.headers['content-md5']);
  });

  it('waits for storage, accepts an existing bucket, and reports failures', async () => {
    let tries = 0;
    await ensureS3(s3Deps({
      s3Fetch: async (url) => {
        if (url.endsWith('?cors')) return { ok: true, status: 200 };
        tries += 1;
        if (tries < 2) throw new Error('connection refused');
        return { ok: false, status: 409 };
      },
    }));
    assert.equal(tries, 2);
    await assert.rejects(
      () => ensureS3(s3Deps({ s3Fetch: async () => ({ ok: false, status: 503 }) })),
      /did not become ready[\s\S]*HTTP 503/,
    );
    await assert.rejects(
      () => ensureS3(s3Deps({
        s3Fetch: async (url) => (url.endsWith('?cors') ? { ok: false, status: 501 } : { ok: true, status: 200 }),
      })),
      /Could not set CORS/,
    );
  });

  it('reuses a running container and starts a stopped one without removing it', async () => {
    const running = [];
    await ensureS3(s3Deps({
      containerState: async () => 'running',
      portInUse: async () => { throw new Error('port check'); },
      run: async (_cmd, args) => { running.push(args[0]); },
    }));
    assert.deepEqual(running, []);
    const stopped = [];
    await ensureS3(s3Deps({
      containerState: async () => 'stopped',
      run: async (_cmd, args) => { stopped.push(args); },
    }));
    assert.deepEqual(stopped, [['start', S3_CONTAINER]]);
    await assert.rejects(
      () => ensureS3(s3Deps({
        portInUse: async () => true,
        run: async () => { throw new Error('docker should not run'); },
      })),
      new RegExp(`127\\.0\\.0\\.1:${S3_PORT}[\\s\\S]*does not stop or remove`),
    );
  });
});

describe('dev user', () => {
  it('creates a confirmed user and profile against the local API', async () => {
    const calls = [];
    await ensureDevUser({
      url: 'http://127.0.0.1:54321/',
      serviceKey: 'service-key',
      fetch: async (url, options) => {
        calls.push({ url, options });
        if (options.method === 'POST' && url.endsWith('/auth/v1/admin/users')) return jsonResponse(200, { id: 'user-1' });
        if (options.method === 'POST' && url.endsWith('/user_profiles')) return jsonResponse(201, {});
        throw new Error(url);
      },
    });
    const create = JSON.parse(calls[0].options.body);
    assert.equal(calls[0].url, 'http://127.0.0.1:54321/auth/v1/admin/users');
    assert.equal(create.email, DEV_USER_EMAIL);
    assert.equal(create.password, DEV_USER_PASSWORD);
    assert.equal(create.email_confirm, true);
    assert.equal(create.user_metadata.onboarding_wizard_seen, true);
    assert.equal(calls[0].options.headers.Authorization, 'Bearer service-key');
    assert.equal(calls[0].options.redirect, 'error');
    const profile = JSON.parse(calls[1].options.body);
    assert.equal(profile.id, 'user-1');
    assert.equal(profile.subscription_status, 'beta');
    assert.equal(calls[1].options.headers.Prefer, 'resolution=merge-duplicates,return=minimal');
  });

  it('updates the password when the user already exists', async () => {
    const methods = [];
    await ensureDevUser({
      url: 'http://localhost:54321',
      serviceKey: 'service-key',
      fetch: async (url, options) => {
        methods.push(`${options.method ?? 'GET'} ${url}`);
        if (options.method === 'POST' && url.endsWith('/auth/v1/admin/users')) return jsonResponse(422, {});
        if (url.includes('filter=')) return jsonResponse(200, { users: [{ id: 'user-9', email: DEV_USER_EMAIL }] });
        if (options.method === 'PUT') return jsonResponse(200, {});
        if (url.endsWith('/user_profiles')) return jsonResponse(201, {});
        throw new Error(url);
      },
    });
    assert.equal(methods[1].includes(encodeURIComponent(DEV_USER_EMAIL)), true);
    assert.match(methods[2], /^PUT http:\/\/localhost:54321\/auth\/v1\/admin\/users\/user-9$/);
  });

  it('does not call the network for a hosted URL or invent a user id', async () => {
    await assert.rejects(
      () => ensureDevUser({ url: 'https://abc.supabase.co', serviceKey: 'service-key', fetch: async () => { throw new Error('called'); } }),
      /non-local Supabase/,
    );
    await assert.rejects(
      () => ensureDevUser({
        url: 'http://127.0.0.1:54321',
        serviceKey: 'service-key',
        fetch: async (url, options) => {
          if (options.method === 'POST' && url.endsWith('/auth/v1/admin/users')) return jsonResponse(500, {});
          if (url.includes('filter=')) return jsonResponse(200, { users: [] });
          throw new Error(`unexpected ${url}`);
        },
      }),
      (error) => error.message.includes('Could not create or find') && !error.message.includes(DEV_USER_PASSWORD),
    );
  });
});

describe('runSetup', () => {
  function layout(dir, { envText = null, sql = 'select 1;\n' } = {}) {
    const envPath = path.join(dir, '.env');
    if (envText !== null) writeFileSync(envPath, envText, { mode: 0o600 });
    return {
      repoRoot: '/repo',
      configPath: '/repo/apps/web/cypress/supabase/config.toml',
      cypressDir: '/repo/apps/web/cypress',
      envPath,
      sqlPath: '/repo/supabase/self-hosted.sql',
      mcpPackagePath: '/repo/apps/mcp/package.json',
      exists: (file) => {
        if (file === envPath) return envText !== null || statExists(envPath);
        return file.endsWith('self-hosted.sql') && sql !== null;
      },
      readFile: (file) => {
        if (file === envPath) return readFileSync(envPath, 'utf8');
        if (file.endsWith('config.toml')) return CONFIG;
        if (file.endsWith('self-hosted.sql')) return sql ?? '';
        if (file.endsWith('package.json')) return '{"version":"1.52.0"}\n';
        throw new Error(file);
      },
      writePrivateFile,
      loadPrereqs: async () => ({ nodeVersion: '20.10.0', pnpmVersion: '10.22.0', dockerOk: true }),
      containerState: async () => 'missing',
      sleep: async () => {},
      s3Fetch: async () => ({ ok: true, status: 200 }),
      generateTokenKey,
      generateOauthPrivateKeyPem,
      portInUse: async () => false,
    };
  }

  it('writes a private env, migrates, and prints the local login', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-setup-'));
    try {
      const runner = stackRunner({ failFirstStatus: true });
      const fetches = [];
      const base = layout(dir);
      const result = await runSetup({
        ...base,
        run: async (cmd, args, options) => {
          if (cmd === 'docker') return '';
          return runner.run(cmd, args, options);
        },
        fetch: async (url, options) => {
          fetches.push(url);
          if (options.method === 'POST' && url.endsWith('/auth/v1/admin/users')) return jsonResponse(200, { id: 'user-1' });
          return jsonResponse(201, {});
        },
      });
      assert.equal(result.ok, true);
      assert.match(result.message, new RegExp(`Local email: ${DEV_USER_EMAIL}`));
      assert.match(result.message, new RegExp(`Local password: ${DEV_USER_PASSWORD}`));
      assert.match(result.message, /Applied supabase\/self-hosted.sql/);
      assert.equal(statSync(base.envPath).mode & 0o777, 0o600);
      const values = parseEnvFile(readFileSync(base.envPath, 'utf8'));
      assert.equal(values.NEXT_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:54321');
      assert.equal(values.SUPABASE_SERVICE_ROLE_KEY, 'service-key');
      assert.equal(values.SELF_HOSTED, 'true');
      assert.equal(values.REQUIRED_MCP_VERSION, '1.52.0');
      assert.equal(fetches[0], 'http://127.0.0.1:54321/auth/v1/admin/users');
      assert.equal(runner.calls.some((call) => commandKind(call.args) === 'push'), true);
      const before = readFileSync(base.envPath);
      const again = await runSetup({
        ...base,
        exists: (file) => (file === base.envPath ? true : base.exists(file)),
        containerState: async () => 'running',
        run: async (cmd, args, options) => {
          if (cmd === 'docker') return '';
          return stackRunner().run(cmd, args, options);
        },
        fetch: async () => jsonResponse(200, { users: [{ id: 'user-1', email: DEV_USER_EMAIL }] }),
      });
      assert.match(again.message, /Left existing apps\/web\/.env unchanged/);
      assert.equal(readFileSync(base.envPath).equals(before), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does nothing when the existing env points at hosted Supabase', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-setup-remote-'));
    try {
      const envText = 'NEXT_PUBLIC_SUPABASE_URL="https://user:secret@abc.supabase.co"\n';
      const result = await runSetup({
        ...layout(dir, { envText }),
        run: async () => { throw new Error('should not run'); },
        fetch: async () => { throw new Error('should not fetch'); },
        loadPrereqs: async () => { throw new Error('should not check tools'); },
        writePrivateFile: () => { throw new Error('should not write'); },
      });
      assert.equal(result.ok, false);
      assert.match(result.message, /abc\.supabase\.co/);
      assert.equal(result.message.includes('secret'), false);
      assert.match(result.message, /Nothing was started, migrated, or seeded/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not start Supabase when prerequisites fail', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dev-setup-prereq-'));
    try {
      await assert.rejects(
        () => runSetup({
          ...layout(dir),
          loadPrereqs: async () => ({ nodeVersion: '18.0.0', pnpmVersion: '10.22.0', dockerOk: true }),
          run: async () => { throw new Error('should not run'); },
        }),
        /Node.js 20/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('process runner and ports', () => {
  it('returns stdout and keeps stdout secrets out of failures', async () => {
    const run = createProcessRunner();
    const output = await run(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', 'ok'], { input: 'ignored' });
    assert.equal(output, 'ok');
    const piped = await run(process.execPath, ['-e', 'let s="";process.stdin.on("data",(c)=>s+=c);process.stdin.on("end",()=>process.stdout.write(s))'], { input: 'select 1;' });
    assert.equal(piped, 'select 1;');
    await assert.rejects(
      () => run(process.execPath, ['-e', 'process.stdout.write("secret-value");process.stderr.write("boom");process.exit(1)']),
      (error) => error.message.includes('boom') && !error.message.includes('secret-value'),
    );
    await assert.rejects(() => run('definitely-missing-bin-dev-setup', []), /not found on PATH/);
  });

  it('detects a listener on 127.0.0.1', async () => {
    const server = net.createServer();
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const { port } = server.address();
      assert.equal(await portInUse(port), true);
    } finally {
      await new Promise((resolve) => { server.close(resolve); });
    }
  });
});

describe('repo wiring', () => {
  it('keeps .env.example free of comments and documents every key in ENV.md', () => {
    const text = readFileSync(path.join(root, 'apps/web/.env.example'), 'utf8');
    const keys = text.split('\n').map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1]).filter(Boolean);
    assert.deepEqual(keys, EXAMPLE_KEYS);
    assert.equal(text.includes('#'), false);
    const doc = readFileSync(path.join(root, 'apps/web/ENV.md'), 'utf8');
    for (const key of keys) assert.ok(doc.includes(`| \`${key}\` |`), `ENV.md is missing ${key}`);
  });

  it('points pnpm dev:setup at the local script and not pnpm setup', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts['dev:setup'], 'node scripts/dev/setup.mjs');
    assert.equal(pkg.scripts.setup, undefined);
    const contributing = readFileSync(path.join(root, 'CONTRIBUTING.md'), 'utf8');
    const install = contributing.indexOf('pnpm install');
    const setup = contributing.indexOf('pnpm dev:setup');
    const web = contributing.indexOf('pnpm dev:web');
    assert.ok(install !== -1 && setup !== -1 && web !== -1 && install < setup && setup < web);
  });

  it('keeps the CI action on the shared stack script and the E2E contract', () => {
    const action = readFileSync(path.join(root, '.github/actions/local-supabase/action.yml'), 'utf8');
    assert.match(action, new RegExp(`version: '${SUPABASE_VERSION}'`));
    assert.match(action, /scripts\/dev\/supabase-stack\.mjs/);
    assert.equal(action.includes('supabase start'), false);
    assert.equal(action.includes('db push'), false);
    assert.match(action, /NEXT_PUBLIC_SUPABASE_URL/);
    assert.match(action, /NEXT_PUBLIC_SUPABASE_ANON_KEY/);
    assert.match(action, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.match(action, /seed-e2e\.sh/);
    assert.equal(action.includes('SELF_HOSTED'), false);
    assert.equal(action.includes('seaweedfs'), false);
    assert.equal(action.includes(DEV_USER_EMAIL), false);
  });
});

function statExists(file) {
  try {
    statSync(file);
    return true;
  } catch {
    return false;
  }
}
