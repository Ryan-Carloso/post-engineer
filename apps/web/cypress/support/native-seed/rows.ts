type NativeSeedNetwork = 'youtube' | 'facebook' | 'fanvue';

export interface SeedRow {
  table: string;
  onConflict: string;
  body: Record<string, unknown>;
}

export interface SeedAccount {
  id: string;
  provider: NativeSeedNetwork;
  accountId: string;
  label: string;
  remoteId: string;
}

export interface NativeSeedScenario {
  name: string;
  slotId: string;
  publishLeadMs: number;
}

export interface SeedTokenPayload {
  access_token: string;
  token_type: string;
  expiry_date: number;
}

export interface SeedInput {
  userId: string;
  now: Date;
  scenario: string;
  encrypt: (payload: SeedTokenPayload) => string;
}

const MINUTE_MS = 60 * 1000;
const ACCESS_CHECK_LEAD_MS = 15 * MINUTE_MS;

export const SEED_PERSONA_ID = 'a11c0f00-0000-4000-8000-0000000e2e01';
export const SEED_SCHEDULE_ID = 'a11c0f00-0000-4000-8000-0000000e2e02';
export const SEED_KEEPER_SLOT_ID = 'a11c0f00-0000-4000-8000-0000000e2e03';
export const SEED_SLOT_LEAD_MS = 45 * MINUTE_MS;
const SEED_TOKEN_TTL_MS = 365 * 24 * 60 * MINUTE_MS;
export const SEED_TIMEZONE = 'Europe/Lisbon';

const SEED_SCENARIOS: readonly NativeSeedScenario[] = [
  { name: 'edit', slotId: 'a11c0f00-0000-4000-8000-0000000000a1', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'delete', slotId: 'a11c0f00-0000-4000-8000-0000000000a2', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'delete-refused', slotId: 'a11c0f00-0000-4000-8000-0000000000a3', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'out-of-sync', slotId: 'a11c0f00-0000-4000-8000-0000000000a4', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'freeze', slotId: 'a11c0f00-0000-4000-8000-0000000000a5', publishLeadMs: 90 * 1000 },
  { name: 'access-lapse', slotId: 'a11c0f00-0000-4000-8000-0000000000a6', publishLeadMs: 10 * MINUTE_MS },
];

export const SEED_ACCOUNTS: readonly SeedAccount[] = [
  {
    id: 'a11c0f00-0000-4000-8000-0000000e2f1',
    provider: 'youtube',
    accountId: 'UC-e2e-native-youtube',
    label: 'E2E Native YouTube Channel',
    remoteId: 'ytNativeVideo1',
  },
  {
    id: 'a11c0f00-0000-4000-8000-0000000e2f2',
    provider: 'facebook',
    accountId: 'page-e2e-native-facebook',
    label: 'E2E Native Facebook Page',
    remoteId: 'fbNativeVideo1',
  },
  {
    id: 'a11c0f00-0000-4000-8000-0000000e2f3',
    provider: 'fanvue',
    accountId: 'creator-e2e-native-fanvue',
    label: 'E2E Native Fanvue Creator',
    remoteId: 'fanvueNativePost1',
  },
];

const SLOT_TITLE = 'E2E native scheduled post';
const SLOT_DESCRIPTION = 'The E2E native scheduling spec drives these edits.';
const SLOT_MEDIA_REF = 'e2e-native/clip.mp4';

export function seedScenarioNames(): string[] {
  return SEED_SCENARIOS.map((scenario) => scenario.name);
}

export function seedScenarioOf(name: unknown): NativeSeedScenario {
  const scenario = SEED_SCENARIOS.find((entry) => entry.name === name);
  if (scenario === undefined) {
    throw new Error(`unknown native seed scenario ${String(name)}; expected one of ${seedScenarioNames().join(', ')}`);
  }
  return scenario;
}

function accountColumn(provider: NativeSeedNetwork): string {
  return `${provider}_account_ids`;
}

function nextEventAtOf(publishAt: string): string {
  return new Date(Date.parse(publishAt) - ACCESS_CHECK_LEAD_MS).toISOString();
}

function outcomeOf(account: SeedAccount, publishAt: string): Record<string, unknown> {
  return {
    provider: account.provider,
    accountId: account.accountId,
    video: 'e2e-native-video',
    status: 'scheduled',
    attempts: 0,
    code: null,
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
    native: {
      network: account.provider,
      remoteId: account.remoteId,
      publishAt,
      syncedVersion: 1,
      status: 'scheduled',
    },
    nextEventAt: nextEventAtOf(publishAt),
  };
}

function slotBody(id: string, userId: string, slotAt: string, publishAt: string): Record<string, unknown> {
  return {
    id,
    user_id: userId,
    schedule_id: SEED_SCHEDULE_ID,
    slot_at: slotAt,
    status: 'ready',
    title: SLOT_TITLE,
    description: SLOT_DESCRIPTION,
    media_kind: 'upload',
    media_ref: SLOT_MEDIA_REF,
    media_content_type: 'video/mp4',
    youtube_tags: ['e2e', 'native'],
    youtube_privacy: 'private',
    publish_attempts: 0,
    publish_not_before: null,
    media_expires_at: null,
    dispatch_at: null,
    publish_outcomes: SEED_ACCOUNTS.map((account) => outcomeOf(account, publishAt)),
  };
}

export function personaRow(userId: string): SeedRow {
  return {
    table: 'personas',
    onConflict: 'id',
    body: { id: SEED_PERSONA_ID, user_id: userId, name: 'E2E Native Persona', ai_label: true },
  };
}

export function scheduleRow(userId: string): SeedRow {
  const accountColumns: Record<string, string[]> = {};
  for (const account of SEED_ACCOUNTS) accountColumns[accountColumn(account.provider)] = [account.accountId];
  return {
    table: 'schedules',
    onConflict: 'id',
    body: {
      id: SEED_SCHEDULE_ID,
      user_id: userId,
      persona_id: SEED_PERSONA_ID,
      providers: SEED_ACCOUNTS.map((account) => account.provider),
      publish_mode: 'scheduled',
      timezone: SEED_TIMEZONE,
      active: true,
      ...accountColumns,
    },
  };
}

export function accountRows(userId: string, now: Date, encrypt: (payload: SeedTokenPayload) => string): SeedRow[] {
  return SEED_ACCOUNTS.map((account) => ({
    table: 'social_accounts',
    onConflict: 'id',
    body: {
      id: account.id,
      user_id: userId,
      provider: account.provider,
      provider_account_id: account.accountId,
      account_name: account.label,
      account_metadata: {},
      encrypted_tokens: encrypt({
        access_token: `fake-${account.provider}-access-token`,
        token_type: 'Bearer',
        expiry_date: now.getTime() + SEED_TOKEN_TTL_MS,
      }),
      needs_reconnect: false,
    },
  }));
}

export function accountBindingRows(): SeedRow[] {
  return SEED_ACCOUNTS.map((account) => ({
    table: 'persona_default_accounts',
    onConflict: 'persona_id,provider,provider_account_id',
    body: { persona_id: SEED_PERSONA_ID, provider: account.provider, provider_account_id: account.accountId },
  }));
}

export function keeperSlotRow(userId: string, now: Date): SeedRow {
  const slotAt = new Date(now.getTime() + 2 * SEED_SLOT_LEAD_MS).toISOString();
  return {
    table: 'scheduled_posts',
    onConflict: 'id',
    body: { ...slotBody(SEED_KEEPER_SLOT_ID, userId, slotAt, slotAt), publish_outcomes: [] },
  };
}

export function scenarioSlotRow(input: SeedInput): SeedRow {
  const scenario = seedScenarioOf(input.scenario);
  const slotAt = new Date(input.now.getTime() + SEED_SLOT_LEAD_MS).toISOString();
  const publishAt = new Date(input.now.getTime() + scenario.publishLeadMs).toISOString();
  return {
    table: 'scheduled_posts',
    onConflict: 'id',
    body: slotBody(scenario.slotId, input.userId, slotAt, publishAt),
  };
}

export function seedRows(input: SeedInput): SeedRow[] {
  return [
    personaRow(input.userId),
    ...accountRows(input.userId, input.now, input.encrypt),
    ...accountBindingRows(),
    scheduleRow(input.userId),
    keeperSlotRow(input.userId, input.now),
    scenarioSlotRow(input),
  ];
}
