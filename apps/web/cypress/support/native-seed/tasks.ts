import { execFile } from 'node:child_process';
import path from 'node:path';

const SUPABASE_URL_KEY = 'NEXT_PUBLIC_SUPABASE_URL';
const SERVICE_KEY = 'SUPABASE_SERVICE_ROLE_KEY';
const TEST_EMAIL_KEY = 'E2E_TEST_EMAIL';
const SEED_SCRIPT = 'cypress/supabase/seed-native.mjs';
const SEED_ARGS = ['--conditions=react-server'];
const TIMEOUT_MS = 60_000;

export interface NativeSeedResult {
  scenario: string;
  slotId: string;
  rows: number;
}

interface SeededSlotOutcome {
  provider: string;
  accountId: string;
  status: string;
  native: string | null;
  nextEventAt: string | null;
}

export interface SeededSlot {
  id: string;
  status: string;
  slotAt: string;
  dispatchAt: string | null;
  outcomes: SeededSlotOutcome[];
}

interface SlotRow {
  id: string;
  status: string;
  slot_at: string;
  dispatch_at: string | null;
  publish_outcomes: unknown;
}

function requiredEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') throw new Error(`${key} is not set for the native E2E seed`);
  return value;
}

function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null && !Array.isArray(entry));
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function outcomeOf(row: Record<string, unknown>): SeededSlotOutcome {
  const native = row.native;
  const network = typeof native === 'object' && native !== null && !Array.isArray(native)
    ? textOf((native as Record<string, unknown>).network)
    : null;
  return {
    provider: textOf(row.provider) ?? '',
    accountId: textOf(row.accountId) ?? '',
    status: textOf(row.status) ?? '',
    native: network,
    nextEventAt: textOf(row.nextEventAt),
  };
}

function slotOf(row: SlotRow): SeededSlot {
  return {
    id: row.id,
    status: row.status,
    slotAt: row.slot_at,
    dispatchAt: textOf(row.dispatch_at),
    outcomes: records(row.publish_outcomes).map(outcomeOf),
  };
}

export async function seedNativeScenario(scenario: unknown, env: NodeJS.ProcessEnv = process.env): Promise<NativeSeedResult> {
  if (typeof scenario !== 'string' || scenario === '') throw new Error('native:seed needs a scenario name');
  requiredEnv(env, SUPABASE_URL_KEY);
  requiredEnv(env, SERVICE_KEY);
  requiredEnv(env, TEST_EMAIL_KEY);
  return new Promise((resolve, reject) => {
    const script = path.resolve(process.cwd(), SEED_SCRIPT);
    const args = [...SEED_ARGS, script, '--scenario', scenario];
    execFile(process.execPath, args, { cwd: process.cwd(), env, timeout: TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error !== null) {
        reject(new Error(`the native E2E seed failed: ${stderr.trim() === '' ? error.message : stderr.trim()}`));
        return;
      }
      if (stdout.trim() === '') {
        reject(new Error('the native E2E seed printed nothing'));
        return;
      }
      resolve(JSON.parse(stdout) as NativeSeedResult);
    });
  });
}

export async function readSeededSlot(slotId: unknown, env: NodeJS.ProcessEnv = process.env): Promise<SeededSlot | null> {
  if (typeof slotId !== 'string' || slotId === '') throw new Error('native:slot needs a slot id');
  const base = localStack(requiredEnv(env, SUPABASE_URL_KEY), 'native:slot');
  const key = requiredEnv(env, SERVICE_KEY);
  const url = `${base}/rest/v1/scheduled_posts?id=eq.${encodeURIComponent(slotId)}&select=id,status,slot_at,dispatch_at,publish_outcomes`;
  const response = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new Error(`the seeded slot read answered ${response.status}`);
  const rows = (await response.json()) as SlotRow[];
  const row = rows[0];
  return row === undefined ? null : slotOf(row);
}

const LOCAL_STACK = /^http:\/\/(127\.0\.0\.1|localhost):/;

export interface E2EAccessResult {
  userId: string;
  accessUntil: string;
}

function localStack(base: string, task = 'native:access'): string {
  if (!LOCAL_STACK.test(base)) {
    throw new Error(`${task} only touches a local Supabase stack (got ${base})`);
  }
  return base;
}

function accessUntilOf(value: unknown): string {
  const until = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).until : undefined;
  if (typeof until !== 'string' || Number.isNaN(Date.parse(until))) {
    throw new Error('native:access needs an until instant');
  }
  return until;
}

async function e2eUserId(base: string, key: string, email: string): Promise<string> {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'return=minimal' };
  const response = await fetch(`${base}/auth/v1/admin/users?page=1&per_page=200`, { headers });
  if (!response.ok) throw new Error(`the auth admin user list answered ${response.status}`);
  const body: unknown = await response.json();
  const users = typeof body === 'object' && body !== null ? records((body as Record<string, unknown>).users) : [];
  const user = users.find((entry) => entry.email === email);
  if (user === undefined || typeof user.id !== 'string') {
    throw new Error(`the E2E user ${email} is not seeded; run cypress/supabase/seed-e2e.sh first`);
  }
  return user.id;
}

export async function setE2EAccess(input: unknown, env: NodeJS.ProcessEnv = process.env): Promise<E2EAccessResult> {
  const accessUntil = accessUntilOf(input);
  const base = localStack(requiredEnv(env, SUPABASE_URL_KEY));
  const key = requiredEnv(env, SERVICE_KEY);
  const userId = await e2eUserId(base, key, requiredEnv(env, TEST_EMAIL_KEY));
  const response = await fetch(`${base}/rest/v1/user_profiles?id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ access_until: accessUntil }),
  });
  if (!response.ok) throw new Error(`the user_profiles access change answered ${response.status}`);
  return { userId, accessUntil };
}
