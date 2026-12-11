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
  outcomes: SeededSlotOutcome[];
}

interface SlotRow {
  id: string;
  status: string;
  slot_at: string;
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
  const base = requiredEnv(env, SUPABASE_URL_KEY);
  const key = requiredEnv(env, SERVICE_KEY);
  const url = `${base}/rest/v1/scheduled_posts?id=eq.${encodeURIComponent(slotId)}&select=id,status,slot_at,publish_outcomes`;
  const response = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new Error(`the seeded slot read answered ${response.status}`);
  const rows = (await response.json()) as SlotRow[];
  const row = rows[0];
  return row === undefined ? null : slotOf(row);
}
