import type { Database } from '../../../lib/supabase/database.gen';
import type { AccountTokenEncryptionContext } from '../../../lib/token-crypto';

type SeedEncrypt = (payload: SeedTokenPayload, context: AccountTokenEncryptionContext) => string;

type NativeSeedNetwork = 'youtube' | 'facebook' | 'fanvue';

type SeedTable = 'personas' | 'schedules' | 'social_accounts' | 'persona_default_accounts' | 'scheduled_posts';

type SeedInsert<T extends SeedTable> = Database['public']['Tables'][T]['Insert'];

export type SeedRow = {
  [T in SeedTable]: { table: T; onConflict: string; body: SeedInsert<T> };
}[SeedTable];

type SeedRowOf<T extends SeedTable> = Extract<SeedRow, { table: T }>;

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
  slotLeadMs?: number;
}

interface SeedTokenPayload {
  access_token: string;
  token_type: string;
  expiry_date: number;
}

export interface SeedInput {
  userId: string;
  now: Date;
  scenario: string;
  encrypt: SeedEncrypt;
}

const MINUTE_MS = 60 * 1000;

export const SEED_PERSONA_ID = 'a11c0f00-0000-4000-8000-0000000e2e01';
export const SEED_SCHEDULE_ID = 'a11c0f00-0000-4000-8000-0000000e2e02';
export const SEED_KEEPER_SLOT_ID = 'a11c0f00-0000-4000-8000-0000000e2e03';
export const SEED_MIXED_SCHEDULE_ID = 'a11c0f00-0000-4000-8000-0000000e2e04';
export const SEED_MIXED_ACCOUNT_ID = 'a11c0f00-0000-4000-8000-0000000e2f04';
export const SEED_SLOT_LEAD_MS = 45 * MINUTE_MS;
export const SEED_MIXED_LEAD_MS = 12 * MINUTE_MS;
const SEED_TOKEN_TTL_MS = 365 * 24 * 60 * MINUTE_MS;
export const SEED_TIMEZONE = 'Europe/Lisbon';

const SEED_SCENARIOS: readonly NativeSeedScenario[] = [
  { name: 'edit', slotId: 'a11c0f00-0000-4000-8000-0000000000a1', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'delete', slotId: 'a11c0f00-0000-4000-8000-0000000000a2', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'delete-refused', slotId: 'a11c0f00-0000-4000-8000-0000000000a3', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'out-of-sync', slotId: 'a11c0f00-0000-4000-8000-0000000000a4', publishLeadMs: SEED_SLOT_LEAD_MS },
  { name: 'freeze', slotId: 'a11c0f00-0000-4000-8000-0000000000a5', publishLeadMs: 90 * 1000 },
  { name: 'access-lapse', slotId: 'a11c0f00-0000-4000-8000-0000000000a6', publishLeadMs: 10 * MINUTE_MS },
  {
    name: 'mixed',
    slotId: 'a11c0f00-0000-4000-8000-0000000000a7',
    publishLeadMs: SEED_MIXED_LEAD_MS,
    slotLeadMs: SEED_MIXED_LEAD_MS,
  },
];

export const SEED_ACCOUNTS: readonly SeedAccount[] = [
  {
    id: 'a11c0f00-0000-4000-8000-0000000e2f01',
    provider: 'youtube',
    accountId: 'UC-e2e-native-youtube',
    label: 'E2E Native YouTube Channel',
    remoteId: 'ytNativeVideo1',
  },
  {
    id: 'a11c0f00-0000-4000-8000-0000000e2f02',
    provider: 'facebook',
    accountId: 'page-e2e-native-facebook',
    label: 'E2E Native Facebook Page',
    remoteId: 'fbNativeVideo1',
  },
  {
    id: 'a11c0f00-0000-4000-8000-0000000e2f03',
    provider: 'fanvue',
    accountId: 'creator-e2e-native-fanvue',
    label: 'E2E Native Fanvue Creator',
    remoteId: 'fanvueNativePost1',
  },
];

export const SEED_MIXED_ACCOUNT = {
  id: SEED_MIXED_ACCOUNT_ID,
  provider: 'instagram' as const,
  accountId: 'ig-e2e-native',
  label: 'E2E Native Instagram Account',
};

const SLOT_TITLE = 'E2E native scheduled post';
const SLOT_DESCRIPTION = 'The E2E native scheduling spec drives these edits.';
const SLOT_MEDIA_PREFIX = 'e2e-native';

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

function accountIdsOf(provider: NativeSeedNetwork): string[] {
  return SEED_ACCOUNTS.filter((account) => account.provider === provider).map((account) => account.accountId);
}

const ACCESS_CHECK_LEAD_MS = 15 * MINUTE_MS;
const CONFIRM_LEAD_MS = 5 * MINUTE_MS;

function nativeNextEventAt(publishAt: string, now: Date): string {
  const publishAtMs = Date.parse(publishAt);
  const accessCheckAt = publishAtMs - ACCESS_CHECK_LEAD_MS;
  if (accessCheckAt > now.getTime()) return new Date(accessCheckAt).toISOString();
  return new Date(Math.max(publishAtMs + CONFIRM_LEAD_MS, now.getTime())).toISOString();
}

function outcomeOf(account: SeedAccount, publishAt: string, now: Date, attempts = 0): Record<string, unknown> {
  return {
    provider: account.provider,
    accountId: account.accountId,
    video: 'e2e-native-video',
    status: 'scheduled',
    attempts,
    code: null,
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
    nextEventAt: nativeNextEventAt(publishAt, now),
    native: {
      network: account.provider,
      remoteId: account.remoteId,
      publishAt,
      syncedVersion: 1,
      status: 'scheduled',
      ...(account.provider === 'youtube' ? { privacy: 'public' } : {}),
    },
  };
}

interface SlotOverrides {
  scheduleId: string;
  outcomes: Record<string, unknown>[];
}

function mixedOutcomes(publishAt: string, now: Date): Record<string, unknown>[] {
  const youtube = SEED_ACCOUNTS.find((account) => account.provider === 'youtube');
  if (youtube === undefined) throw new Error('the native seed has no youtube account');
  return [
    outcomeOf(youtube, publishAt, now, 1),
    {
      provider: SEED_MIXED_ACCOUNT.provider,
      accountId: SEED_MIXED_ACCOUNT.accountId,
      video: '',
      status: 'scheduled_pending',
      attempts: 0,
      code: null,
      requiresUser: false,
      notice: null,
      error: null,
      retryAt: null,
    },
  ];
}

function slotBody(
  id: string,
  userId: string,
  now: Date,
  slotAt: string,
  publishAt: string,
  overrides?: SlotOverrides,
): SeedInsert<'scheduled_posts'> {
  return {
    id,
    user_id: userId,
    schedule_id: overrides?.scheduleId ?? SEED_SCHEDULE_ID,
    slot_at: slotAt,
    status: 'ready',
    title: SLOT_TITLE,
    description: SLOT_DESCRIPTION,
    media_kind: 'upload',
    media_ref: `${SLOT_MEDIA_PREFIX}/${id}.mp4`,
    media_content_type: 'video/mp4',
    youtube_tags: ['e2e', 'native'],
    youtube_privacy: 'private',
    publish_attempts: 0,
    publish_not_before: null,
    media_expires_at: null,
    dispatch_at: null,
    publish_outcomes: overrides?.outcomes ?? SEED_ACCOUNTS.map((account) => outcomeOf(account, publishAt, now)),
  };
}

export function personaRow(userId: string): SeedRowOf<'personas'> {
  return {
    table: 'personas',
    onConflict: 'id',
    body: { id: SEED_PERSONA_ID, user_id: userId, name: 'E2E Native Persona', ai_label: true },
  };
}

function scheduleBody(
  userId: string,
  overrides: Partial<SeedInsert<'schedules'>>,
): SeedInsert<'schedules'> {
  return {
    id: SEED_SCHEDULE_ID,
    user_id: userId,
    persona_id: SEED_PERSONA_ID,
    providers: [],
    publish_mode: 'scheduled',
    timezone: SEED_TIMEZONE,
    active: true,
    times: [],
    youtube_account_ids: [],
    instagram_account_ids: [],
    bluesky_account_ids: [],
    linkedin_account_ids: [],
    threads_account_ids: [],
    facebook_account_ids: [],
    pinterest_account_ids: [],
    threespeak_account_ids: [],
    fanvue_account_ids: [],
    telegram_account_ids: [],
    tumblr_account_ids: [], ghost_account_ids: [],
    wordpress_account_ids: [],
    blogger_account_ids: [],
    mastodon_account_ids: [],
    devto_account_ids: [],
    hashnode_account_ids: [],
    ...overrides,
  };
}

export function scheduleRow(userId: string): SeedRowOf<'schedules'> {
  return {
    table: 'schedules',
    onConflict: 'id',
    body: scheduleBody(userId, {
      providers: SEED_ACCOUNTS.map((account) => account.provider),
      youtube_account_ids: accountIdsOf('youtube'),
      facebook_account_ids: accountIdsOf('facebook'),
      fanvue_account_ids: accountIdsOf('fanvue'),
    }),
  };
}

export function mixedScheduleRow(userId: string): SeedRowOf<'schedules'> {
  return {
    table: 'schedules',
    onConflict: 'id',
    body: scheduleBody(userId, {
      id: SEED_MIXED_SCHEDULE_ID,
      providers: ['youtube', SEED_MIXED_ACCOUNT.provider],
      youtube_account_ids: accountIdsOf('youtube'),
      instagram_account_ids: [SEED_MIXED_ACCOUNT.accountId],
    }),
  };
}

export function accountRows(userId: string, now: Date, encrypt: SeedEncrypt): SeedRowOf<'social_accounts'>[] {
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
      encrypted_tokens: encrypt(
        {
          access_token: `fake-${account.provider}-access-token`,
          token_type: 'Bearer',
          expiry_date: now.getTime() + SEED_TOKEN_TTL_MS,
        },
        { purpose: 'social-account-tokens', userId, provider: account.provider, accountId: account.accountId },
      ),
      needs_reconnect: false,
    },
  }));
}

export function mixedAccountRow(
  userId: string,
  now: Date,
  encrypt: SeedEncrypt,
): SeedRowOf<'social_accounts'> {
  return {
    table: 'social_accounts',
    onConflict: 'id',
    body: {
      id: SEED_MIXED_ACCOUNT.id,
      user_id: userId,
      provider: SEED_MIXED_ACCOUNT.provider,
      provider_account_id: SEED_MIXED_ACCOUNT.accountId,
      account_name: SEED_MIXED_ACCOUNT.label,
      account_metadata: {},
      encrypted_tokens: encrypt(
        {
          access_token: `fake-${SEED_MIXED_ACCOUNT.provider}-access-token`,
          token_type: 'Bearer',
          expiry_date: now.getTime() + SEED_TOKEN_TTL_MS,
        },
        {
          purpose: 'social-account-tokens',
          userId,
          provider: SEED_MIXED_ACCOUNT.provider,
          accountId: SEED_MIXED_ACCOUNT.accountId,
        },
      ),
      needs_reconnect: false,
    },
  };
}

export function mixedBindingRow(): SeedRowOf<'persona_default_accounts'> {
  return {
    table: 'persona_default_accounts',
    onConflict: 'persona_id,provider,provider_account_id',
    body: {
      persona_id: SEED_PERSONA_ID,
      provider: SEED_MIXED_ACCOUNT.provider,
      provider_account_id: SEED_MIXED_ACCOUNT.accountId,
    },
  };
}

export function accountBindingRows(): SeedRowOf<'persona_default_accounts'>[] {
  return SEED_ACCOUNTS.map((account) => ({
    table: 'persona_default_accounts',
    onConflict: 'persona_id,provider,provider_account_id',
    body: { persona_id: SEED_PERSONA_ID, provider: account.provider, provider_account_id: account.accountId },
  }));
}

export function keeperSlotRow(userId: string, now: Date): SeedRowOf<'scheduled_posts'> {
  const slotAt = new Date(now.getTime() + 2 * SEED_SLOT_LEAD_MS).toISOString();
  return {
    table: 'scheduled_posts',
    onConflict: 'id',
    body: { ...slotBody(SEED_KEEPER_SLOT_ID, userId, now, slotAt, slotAt), publish_outcomes: [] },
  };
}

function scenarioSlotBody(
  input: SeedInput,
  scenario: NativeSeedScenario,
  slotAt: string,
  publishAt: string,
): SeedInsert<'scheduled_posts'> {
  if (scenario.name !== 'mixed') return slotBody(scenario.slotId, input.userId, input.now, slotAt, publishAt);
  return slotBody(scenario.slotId, input.userId, input.now, slotAt, publishAt, {
    scheduleId: SEED_MIXED_SCHEDULE_ID,
    outcomes: mixedOutcomes(publishAt, input.now),
  });
}

export function scenarioSlotRow(input: SeedInput): SeedRowOf<'scheduled_posts'> {
  const scenario = seedScenarioOf(input.scenario);
  const slotAt = new Date(input.now.getTime() + (scenario.slotLeadMs ?? SEED_SLOT_LEAD_MS)).toISOString();
  const publishAt = new Date(input.now.getTime() + scenario.publishLeadMs).toISOString();
  const body = scenarioSlotBody(input, scenario, slotAt, publishAt);
  if (scenario.name === 'access-lapse') {
    const accessCheckAt = new Date(Date.parse(publishAt) - ACCESS_CHECK_LEAD_MS).toISOString();
    body.publish_outcomes = SEED_ACCOUNTS.map((account) => ({
      ...outcomeOf(account, publishAt, input.now),
      nextEventAt: accessCheckAt,
    }));
  }
  return { table: 'scheduled_posts', onConflict: 'id', body };
}

export function seedRows(input: SeedInput): SeedRow[] {
  const mixed = input.scenario === 'mixed';
  return [
    personaRow(input.userId),
    ...accountRows(input.userId, input.now, input.encrypt),
    ...(mixed ? [mixedAccountRow(input.userId, input.now, input.encrypt)] : []),
    ...accountBindingRows(),
    ...(mixed ? [mixedBindingRow()] : []),
    scheduleRow(input.userId),
    ...(mixed ? [mixedScheduleRow(input.userId)] : []),
    keeperSlotRow(input.userId, input.now),
    scenarioSlotRow(input),
  ];
}
