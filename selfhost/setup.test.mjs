import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createPrivateKey } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const realPython = execFileSync('which', ['python3'], { encoding: 'utf8' }).trim();

function parseEnv(text) {
  const out = {};
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const eq = line.indexOf('=');
    const key = line.slice(0, eq);
    let value = line.slice(eq + 1);
    if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    else if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

function mode(path) {
  return statSync(path).mode & 0o777;
}

function layout(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'selfhost-setup-'));
  mkdirSync(join(root, 'apps', 'mcp'), { recursive: true });
  mkdirSync(join(root, 'apps', 'web'), { recursive: true });
  writeFileSync(join(root, 'apps', 'mcp', 'package.json'), '{\n  "name": "post-engineer-mcp",\n  "version": "9.8.7"\n}\n');
  writeFileSync(join(root, 'setup.sh'), readFileSync(join(repo, 'setup.sh')));
  chmodSync(join(root, 'setup.sh'), 0o755);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const curlLog = join(root, 'curl.log');
  const pyLog = join(root, 'py.log');
  const curlConfig = join(root, 'curl.config');
  const curlBody = join(root, 'curl.body');
  const dockerLog = join(root, 'docker.log');
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
printf '%s\\n' "$@" >> "$CURL_LOG"
prev=""
config=""
for arg in "$@"; do
  if [ "$prev" = "--config" ]; then
    config=$arg
  fi
  prev=$arg
done
if [ -n "$config" ]; then
  cp "$config" "$CURL_CONFIG"
  body=$(sed -n 's/^data-binary = "@\\(.*\\)"$/\\1/p' "$config")
  cp "$body" "$CURL_BODY"
fi
printf '200'
`);
  writeFileSync(join(bin, 'python3'), `#!/bin/sh
printf '%s\\n' "$@" >> "$PY_LOG"
exec "$REAL_PYTHON" "$@"
`);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
printf '%s\\n' "$@" >> "$DOCKER_LOG"
exit 99
`);
  chmodSync(join(bin, 'curl'), 0o755);
  chmodSync(join(bin, 'python3'), 0o755);
  chmodSync(join(bin, 'docker'), 0o755);
  const env = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: process.env.HOME ?? '/tmp',
    CURL_LOG: curlLog,
    CURL_CONFIG: curlConfig,
    CURL_BODY: curlBody,
    PY_LOG: pyLog,
    REAL_PYTHON: realPython,
    DOCKER_LOG: dockerLog,
    APP_DOMAIN: 'HTTPS://Example.COM/ignored',
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.test/',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-secret',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
    SUPABASE_DB_URL: 'postgresql://postgres:secret-db-pass@db.example.test:5432/postgres',
    R2_ACCOUNT_ID: 'r2-account',
    R2_ACCESS_KEY_ID: 'r2-access',
    R2_SECRET_ACCESS_KEY: 'r2-secret-value',
    SETUP_ADMIN_EMAIL: 'owner@example.test',
    SETUP_ADMIN_PASSWORD: 'user-password-secret',
    INSTAGRAM_CLIENT_ID: 'should-not-be-written',
    INSTAGRAM_CLIENT_SECRET: 'meta-secret',
    ...extra,
  };
  return { root, env, curlLog, pyLog, curlConfig, curlBody, dockerLog };
}

function runSetup(fixture) {
  return spawnSync('bash', [join(fixture.root, 'setup.sh')], {
    cwd: fixture.root,
    env: fixture.env,
    encoding: 'utf8',
  });
}

test('non-interactive setup writes private env files and does not print secrets', () => {
  const fixture = layout({
    GOOGLE_CLIENT_ID: 'google-client',
    GOOGLE_CLIENT_SECRET: 'google-secret',
  });
  const result = runSetup(fixture);
  assert.equal(result.status, 0, result.stderr);
  const web = parseEnv(readFileSync(join(fixture.root, 'apps', 'web', '.env'), 'utf8'));
  const migrate = parseEnv(readFileSync(join(fixture.root, 'selfhost', '.env'), 'utf8'));
  assert.equal(web.SELF_HOSTED, 'true');
  assert.equal(web.NEXT_PUBLIC_PASSWORD_LOGIN, 'true');
  assert.equal(web.NEXT_PUBLIC_APP_URL, 'https://example.com');
  assert.equal(web.NEXT_PUBLIC_SUPABASE_URL, 'https://db.example.test');
  assert.equal(web.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'anon-key-secret');
  assert.equal(web.SUPABASE_SERVICE_ROLE_KEY, 'service-role-secret');
  assert.equal(web.R2_ACCOUNT_ID, 'r2-account');
  assert.equal(web.R2_ACCESS_KEY_ID, 'r2-access');
  assert.equal(web.R2_SECRET_ACCESS_KEY, 'r2-secret-value');
  assert.equal(web.REQUIRED_MCP_VERSION, '9.8.7');
  assert.equal(web.MCP_RESOURCE, 'https://example.com/mcp');
  assert.equal(web.GOOGLE_CLIENT_ID, 'google-client');
  assert.equal(web.GOOGLE_CLIENT_SECRET, 'google-secret');
  assert.equal(web.GOOGLE_REDIRECT_URI, 'https://example.com/api/google-oauth/callback');
  assert.equal(web.LINKEDIN_CLIENT_ID, undefined);
  assert.equal(web.INSTAGRAM_CLIENT_ID, undefined);
  assert.equal(web.SUPABASE_DB_URL, undefined);
  assert.equal(Buffer.from(web.TOKEN_ENCRYPTION_KEY, 'base64').length, 32);
  const pem = web.MCP_OAUTH_PRIVATE_KEY_PEM.replace(/\\n/g, '\n');
  assert.equal(createPrivateKey(pem).asymmetricKeyDetails.namedCurve, 'prime256v1');
  assert.equal(migrate.APP_DOMAIN, 'example.com');
  assert.equal(migrate.SUPABASE_DB_URL, 'postgresql://postgres:secret-db-pass@db.example.test:5432/postgres');
  assert.equal(migrate.REQUIRED_MCP_VERSION, '9.8.7');
  assert.equal(migrate.MCP_OAUTH_ISSUER, 'https://example.com');
  assert.equal(migrate.MCP_RESOURCE, 'https://example.com/mcp');
  assert.equal(migrate.POST_ENGINEER_API_URL, 'https://example.com');
  assert.equal(mode(join(fixture.root, 'apps', 'web', '.env')), 0o600);
  assert.equal(mode(join(fixture.root, 'selfhost', '.env')), 0o600);
  const output = `${result.stdout}\n${result.stderr}`;
  for (const secret of [
    'anon-key-secret',
    'service-role-secret',
    'secret-db-pass',
    'r2-secret-value',
    'user-password-secret',
    'google-secret',
    web.TOKEN_ENCRYPTION_KEY,
    web.MCP_OAUTH_PRIVATE_KEY_PEM,
  ]) {
    assert.equal(output.includes(secret), false);
  }
  assert.match(result.stdout, /docker compose -f selfhost\/docker-compose\.yml --profile mcp up -d --build/);
  assert.equal(existsSync(fixture.dockerLog), false);
  const body = JSON.parse(readFileSync(fixture.curlBody, 'utf8'));
  assert.equal(body.email, 'owner@example.test');
  assert.equal(body.password, 'user-password-secret');
  assert.equal(body.email_confirm, true);
  const argv = readFileSync(fixture.curlLog, 'utf8') + readFileSync(fixture.pyLog, 'utf8');
  assert.equal(argv.includes('user-password-secret'), false);
  assert.equal(argv.includes('service-role-secret'), false);
  assert.match(readFileSync(fixture.curlConfig, 'utf8'), /service-role-secret/);
});

test('a second run does not rotate TOKEN_ENCRYPTION_KEY or call docker', () => {
  const fixture = layout();
  const first = runSetup(fixture);
  assert.equal(first.status, 0, first.stderr);
  const webPath = join(fixture.root, 'apps', 'web', '.env');
  const migratePath = join(fixture.root, 'selfhost', '.env');
  const beforeWeb = readFileSync(webPath);
  const beforeMigrate = readFileSync(migratePath);
  const again = spawnSync('bash', [join(fixture.root, 'setup.sh')], {
    cwd: fixture.root,
    env: {
      PATH: fixture.env.PATH,
      HOME: fixture.env.HOME,
      TOKEN_ENCRYPTION_KEY: 'different-key-should-not-be-written',
      SUPABASE_DB_URL: 'postgresql://postgres:other@db.example.test/postgres',
      DOCKER_LOG: fixture.dockerLog,
    },
    encoding: 'utf8',
  });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(readFileSync(webPath).equals(beforeWeb), true);
  assert.equal(readFileSync(migratePath).equals(beforeMigrate), true);
  assert.equal(again.stdout.includes('different-key-should-not-be-written'), false);
  assert.equal(existsSync(fixture.dockerLog), false);
});

test('non-interactive setup fails before writing when a required variable is missing', () => {
  const fixture = layout();
  delete fixture.env.APP_DOMAIN;
  const result = runSetup(fixture);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /APP_DOMAIN is required/);
  assert.equal(existsSync(join(fixture.root, 'apps', 'web', '.env')), false);
  assert.equal(existsSync(join(fixture.root, 'selfhost', '.env')), false);
});

test('SETUP_ENABLE_MCP=0 omits the mcp profile', () => {
  const fixture = layout({ SETUP_ENABLE_MCP: '0' });
  const result = runSetup(fixture);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /--profile mcp/);
  assert.match(result.stdout, /docker compose -f selfhost\/docker-compose\.yml up -d --build/);
});

test('self-host compose, Caddy, SQL, and docs stay on the quick path', () => {
  const compose = readFileSync(join(repo, 'selfhost', 'docker-compose.yml'), 'utf8');
  const caddy = readFileSync(join(repo, 'selfhost', 'Caddyfile'), 'utf8');
  const sql = readFileSync(join(repo, 'supabase', 'self-hosted.sql'), 'utf8');
  const guide = readFileSync(join(repo, 'docs', 'SELF_HOSTING.md'), 'utf8');
  const workflow = readFileSync(join(repo, '.github', 'workflows', 'self-host.yml'), 'utf8');
  const readme = readFileSync(join(repo, 'README.md'), 'utf8');
  const readmePt = readFileSync(join(repo, 'README.pt-BR.md'), 'utf8');
  assert.equal(compose.includes('container_name'), false);
  assert.match(compose, /^name: post-engineer-selfhost/m);
  assert.match(compose, /dockerfile: apps\/web\/Dockerfile/);
  assert.match(compose, /condition: service_completed_successfully/);
  const webDockerfile = readFileSync(join(repo, 'apps', 'web', 'Dockerfile'), 'utf8');
  assert.match(webDockerfile, /find \.next\/standalone -type f -name '\.env\*' -delete/);
  assert.match(compose, /profiles: \["mcp"\]/);
  assert.equal(compose.includes('SUPABASE_DB_URL'), false);
  assert.match(caddy, /reverse_proxy web:3000/);
  assert.match(caddy, /max_size 6GB/);
  assert.match(caddy, /header_up X-Forwarded-For \{client_ip\}/);
  assert.match(caddy, /handle \/mcp\*/);
  assert.equal(caddy.includes('3434'), false);
  assert.match(sql, /create or replace function public\.admit_beta_seat\(\)/);
  assert.match(sql, /set search_path = public/);
  assert.match(sql, /2099-01-01T00:00:00Z/);
  assert.equal(existsSync(join(repo, 'supabase', 'migrations', 'self-hosted.sql')), false);
  assert.match(guide, /post-engineer\.com\/mcp/);
  assert.match(guide, /127\.0\.0\.1:8081/);
  assert.match(guide, /\/mcp/);
  assert.match(guide, /\/auth\/callback/);
  assert.equal(guide.includes('002_persona-images'), false);
  assert.equal(guide.includes('127.0.0.1:3434'), false);
  for (const page of [readme, readmePt]) {
    assert.match(page, /pnpm install && pnpm dev:setup && pnpm dev:web/);
    assert.match(page, /\.\/setup\.sh/);
    assert.match(page, /\/auth\/callback/);
    assert.match(page, /post-engineer-mcp@latest/);
    assert.equal(page.includes('002_persona-images'), false);
  }
  const uses = [...workflow.matchAll(/uses: (\S+)/g)].map((match) => match[1]);
  assert.ok(uses.length >= 3);
  for (const target of uses) {
    assert.match(target, /@[0-9a-f]{40}$/);
  }
  assert.match(workflow, /supabase\/self-hosted\.sql/);
  assert.match(workflow, /node --test selfhost\/setup\.test\.mjs/);
  assert.match(workflow, /docker compose -f selfhost\/docker-compose\.yml --profile mcp config/);
  assert.match(workflow, /docker compose -f selfhost\/docker-compose\.yml build web/);
});
