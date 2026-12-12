import { signWakeupBody } from '../../../lib/dispatch/signature';
import { parseWakeupKey, slotWakeupKey } from '../../../lib/dispatch/keys';

const APP_URL_KEY = 'NEXT_PUBLIC_APP_URL';
const SIGNING_SECRET_KEY = 'WAKEUP_SIGNING_SECRET';
const SUPABASE_URL_KEY = 'NEXT_PUBLIC_SUPABASE_URL';
const SERVICE_KEY = 'SUPABASE_SERVICE_ROLE_KEY';
const SLOT_ROUTE = '/api/internal/publish-slot';
const LOCAL_STACK = /^http:\/\/(?:127\.0\.0\.1|localhost):/;

export interface FireAnswer {
  status: number;
  outcome: string | null;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') throw new Error(`${key} is not set for the wake-up fire`);
  return value;
}

function slotIdOf(value: unknown): string {
  if (typeof value !== 'string' || parseWakeupKey(slotWakeupKey(value)) === null) {
    throw new Error('native:fire needs a slot id');
  }
  return value;
}

function dispatchVersionOf(rows: unknown): number {
  const [row] = Array.isArray(rows) ? rows : [];
  const version = typeof row === 'object' && row !== null ? Number((row as Record<string, unknown>).dispatch_version) : NaN;
  if (!Number.isInteger(version) || version < 1) throw new Error('the seeded slot carries no dispatch version');
  return version;
}

async function readDispatchVersion(base: string, key: string, slotId: string): Promise<number> {
  const url = `${base}/rest/v1/scheduled_posts?id=eq.${encodeURIComponent(slotId)}&select=dispatch_version`;
  const response = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new Error(`the dispatch version read answered ${response.status}`);
  return dispatchVersionOf(await response.json());
}

export async function fireSlotWakeup(slotId: unknown, env: NodeJS.ProcessEnv = process.env): Promise<FireAnswer> {
  const id = slotIdOf(slotId);
  const base = required(env, SUPABASE_URL_KEY);
  if (!LOCAL_STACK.test(base)) throw new Error(`native:fire only reads a local Supabase stack (got ${base})`);
  const endpoint = new URL(SLOT_ROUTE, required(env, APP_URL_KEY));
  const key = required(env, SERVICE_KEY);
  const secret = required(env, SIGNING_SECRET_KEY);
  const body = JSON.stringify({ key: slotWakeupKey(id), at: Date.now(), version: await readDispatchVersion(base, key, id) });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-wakeup-timestamp': timestamp,
      'x-wakeup-signature': signWakeupBody(secret, timestamp, body),
    },
    body,
  });
  const answer: unknown = await response.json();
  const outcome = typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>).outcome : null;
  return { status: response.status, outcome: typeof outcome === 'string' ? outcome : null };
}
