#!/usr/bin/env node
import { encryptTokens } from '../../lib/token-crypto.ts';
import { seedRows, seedScenarioOf } from '../support/native-seed/rows.ts';

const SUPABASE_URL_KEY = 'NEXT_PUBLIC_SUPABASE_URL';
const SERVICE_KEY = 'SUPABASE_SERVICE_ROLE_KEY';
const TEST_EMAIL_KEY = 'E2E_TEST_EMAIL';
const LOCAL_STACK = /^http:\/\/(127\.0\.0\.1|localhost):/;
const UPSERT_PREFER = 'resolution=merge-duplicates,return=minimal';

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set for the native E2E seed`);
  return value;
}

function scenarioArg(argv) {
  const index = argv.indexOf('--scenario');
  const value = index === -1 ? undefined : argv[index + 1];
  if (value === undefined || value === '') throw new Error('the native E2E seed needs --scenario <name>');
  return value;
}

function authHeaders(key, prefer) {
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: prefer };
}

async function listUsers(base, key) {
  const response = await fetch(`${base}/auth/v1/admin/users?page=1&per_page=200`, {
    headers: authHeaders(key, 'return=minimal'),
  });
  if (!response.ok) throw new Error(`the auth admin user list answered ${response.status}`);
  const body = await response.json();
  return Array.isArray(body.users) ? body.users : [];
}

function userIdOf(users, email) {
  const user = users.find((entry) => entry !== null && typeof entry === 'object' && entry.email === email);
  if (user === undefined || typeof user.id !== 'string') {
    throw new Error(`the E2E user ${email} is not seeded; run cypress/supabase/seed-e2e.sh first`);
  }
  return user.id;
}

async function upsert(base, key, row) {
  const target = `${base}/rest/v1/${row.table}?on_conflict=${encodeURIComponent(row.onConflict)}`;
  const response = await fetch(target, {
    method: 'POST',
    headers: authHeaders(key, UPSERT_PREFER),
    body: JSON.stringify(row.body),
  });
  if (!response.ok) throw new Error(`${row.table} upsert answered ${response.status}: ${await response.text()}`);
}

async function main() {
  const base = required(SUPABASE_URL_KEY);
  if (!LOCAL_STACK.test(base)) throw new Error(`the native E2E seed only touches a local Supabase stack (got ${base})`);
  const key = required(SERVICE_KEY);
  const email = required(TEST_EMAIL_KEY);
  const scenario = scenarioArg(process.argv.slice(2));
  const slotId = seedScenarioOf(scenario).slotId;
  const userId = userIdOf(await listUsers(base, key), email);
  const rows = seedRows({ userId, now: new Date(), scenario, encrypt: encryptTokens });
  for (const row of rows) await upsert(base, key, row);
  process.stdout.write(JSON.stringify({ scenario, slotId, rows: rows.length }));
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
