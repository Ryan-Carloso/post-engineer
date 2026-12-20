import { describe, it, expect, vi } from 'vitest';
import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import { seedSlotOutcomes } from '@/lib/native/seed';
import { nativeEventTimes } from '@/lib/native/types';
import { applyNativeUpload } from '@/lib/publisher/native-accounts';
import { blankOutcome, nextEventAtOf } from '@/lib/publisher/outcomes';
import { loadOutcomes } from '@/lib/publisher/types';
import {
  SEED_ACCOUNTS,
  SEED_KEEPER_SLOT_ID,
  SEED_MIXED_ACCOUNT,
  SEED_MIXED_ACCOUNT_ID,
  SEED_MIXED_LEAD_MS,
  SEED_MIXED_SCHEDULE_ID,
  SEED_PERSONA_ID,
  SEED_SCHEDULE_ID,
  SEED_SLOT_LEAD_MS,
  SEED_TIMEZONE,
  accountBindingRows,
  accountRows,
  keeperSlotRow,
  mixedAccountRow,
  mixedBindingRow,
  mixedScheduleRow,
  personaRow,
  scheduleRow,
  scenarioSlotRow,
  seedRows,
  seedScenarioNames,
  seedScenarioOf,
} from '../native-seed/rows';

const USER_ID = 'user-e2e-1';
const NOW = new Date('2031-05-06T07:08:09.000Z');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const encrypt = (payload: { access_token: string }): string => `encrypted:${payload.access_token}`;

function idsOf(body: Record<string, unknown>): string[] {
  return ['id', 'persona_id', 'schedule_id']
    .map((key) => body[key])
    .filter((value): value is string => typeof value === 'string' && value !== USER_ID);
}

function outcomesOf(body: Record<string, unknown>): Array<Record<string, unknown>> {
  const outcomes = body.publish_outcomes;
  if (!Array.isArray(outcomes)) throw new Error('publish_outcomes is not a list');
  return outcomes as Array<Record<string, unknown>>;
}

describe('native E2E seed rows', () => {
  it('upserts the persona, the schedule and the account bindings by their primary keys', () => {
    expect(personaRow(USER_ID)).toEqual({
      table: 'personas',
      onConflict: 'id',
      body: { id: SEED_PERSONA_ID, user_id: USER_ID, name: 'E2E Native Persona', ai_label: true, is_real_person: false },
    });

    const schedule = scheduleRow(USER_ID).body;
    expect(schedule).toMatchObject({
      id: SEED_SCHEDULE_ID,
      user_id: USER_ID,
      persona_id: SEED_PERSONA_ID,
      providers: ['youtube', 'facebook', 'fanvue'],
      youtube_account_ids: ['UC-e2e-native-youtube'],
      facebook_account_ids: ['page-e2e-native-facebook'],
      fanvue_account_ids: ['creator-e2e-native-fanvue'],
      publish_mode: 'scheduled',
      timezone: SEED_TIMEZONE,
    });

    const bindings = accountBindingRows();
    expect(bindings).toHaveLength(SEED_ACCOUNTS.length);
    expect(bindings[0]).toEqual({
      table: 'persona_default_accounts',
      onConflict: 'persona_id,provider,provider_account_id',
      body: { persona_id: SEED_PERSONA_ID, provider: 'youtube', provider_account_id: 'UC-e2e-native-youtube' },
    });
  });

  it('stores every account token through the injected encrypt helper', () => {
    const rows = accountRows(USER_ID, NOW, encrypt);
    expect(rows.map((row) => row.body.encrypted_tokens)).toEqual([
      'encrypted:fake-youtube-access-token',
      'encrypted:fake-facebook-access-token',
      'encrypted:fake-fanvue-access-token',
    ]);
    expect(rows[0]?.body).toMatchObject({
      provider: 'youtube',
      provider_account_id: 'UC-e2e-native-youtube',
      account_name: 'E2E Native YouTube Channel',
      needs_reconnect: false,
    });
    expect(rows.map((row) => row.onConflict)).toEqual(['id', 'id', 'id']);
  });

  it('keeps the tokens valid for a year from the seed time', () => {
    const spy = vi.fn((payload: { expiry_date: number }) => `token:${payload.expiry_date}`);
    accountRows(USER_ID, NOW, spy);
    expect(spy).toHaveBeenCalledTimes(SEED_ACCOUNTS.length);
    expect(spy.mock.calls[0]?.[0].expiry_date).toBe(NOW.getTime() + 365 * 24 * 60 * 60 * 1000);
  });

  it('seeds a ready slot whose native outcomes point at the three fake items', () => {
    const row = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario: 'edit', encrypt });
    expect(row.table).toBe('scheduled_posts');
    expect(row.body).toMatchObject({
      schedule_id: SEED_SCHEDULE_ID,
      user_id: USER_ID,
      status: 'ready',
      media_kind: 'upload',
      media_ref: `e2e-native/${seedScenarioOf('edit').slotId}.mp4`,
      youtube_tags: ['e2e', 'native'],
      slot_at: new Date(NOW.getTime() + SEED_SLOT_LEAD_MS).toISOString(),
    });
    const outcomes = outcomesOf(row.body);
    expect(outcomes.map((outcome) => outcome.accountId)).toEqual([
      'UC-e2e-native-youtube',
      'page-e2e-native-facebook',
      'creator-e2e-native-fanvue',
    ]);
    expect(outcomes[0]).toMatchObject({
      provider: 'youtube',
      status: 'scheduled',
      native: {
        network: 'youtube',
        remoteId: 'ytNativeVideo1',
        publishAt: new Date(NOW.getTime() + SEED_SLOT_LEAD_MS).toISOString(),
        syncedVersion: 1,
        status: 'scheduled',
      },
    });
  });

  it('puts the freeze slot ninety seconds from its network publish time inside a far slot', () => {
    const row = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario: 'freeze', encrypt });
    const outcomes = outcomesOf(row.body);
    const native = outcomes[0]?.native as Record<string, unknown>;
    expect(native.publishAt).toBe(new Date(NOW.getTime() + 90_000).toISOString());
    expect(row.body.slot_at).toBe(new Date(NOW.getTime() + SEED_SLOT_LEAD_MS).toISOString());
  });

  it('seeds a keeper slot with no outcomes so the schedule is never on its last slot', () => {
    const row = keeperSlotRow(USER_ID, NOW);
    expect(row.body.id).toBe(SEED_KEEPER_SLOT_ID);
    expect(row.body.publish_outcomes).toEqual([]);
  });

  it('lists the scenarios the spec and the seed script share', () => {
    expect(seedScenarioNames()).toEqual([
      'edit',
      'delete',
      'delete-refused',
      'out-of-sync',
      'freeze',
      'access-lapse',
      'mixed',
    ]);
    expect(seedScenarioOf('freeze').publishLeadMs).toBe(90_000);
    expect(seedScenarioOf('mixed').publishLeadMs).toBe(SEED_MIXED_LEAD_MS);
    expect(seedScenarioOf('mixed').slotLeadMs).toBe(SEED_MIXED_LEAD_MS);
    expect(() => seedScenarioOf('nope')).toThrow(/unknown native seed scenario nope/);
  });

  it('seeds the access check the app itself would schedule next', () => {
    const row = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario: 'edit', encrypt });
    const native = outcomesOf(row.body)[0]?.native as Record<string, unknown>;
    const times = nativeEventTimes(String(native.publishAt), NOW);
    expect(times).not.toBeNull();
    expect(outcomesOf(row.body).map((outcome) => outcome.nextEventAt)).toEqual([
      times?.accessCheckAt.toISOString(),
      times?.accessCheckAt.toISOString(),
      times?.accessCheckAt.toISOString(),
    ]);
  });

  it('seeds the access-lapse slot with its access check already due', () => {
    const row = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario: 'access-lapse', encrypt });
    const nextEventAt = outcomesOf(row.body).map((outcome) => Date.parse(String(outcome.nextEventAt)));
    expect(nextEventAt.every((at) => at <= NOW.getTime())).toBe(true);
    expect(outcomesOf(row.body).every((outcome) => outcome.status === 'scheduled')).toBe(true);
  });

  it('adds the instagram account, its schedule and its binding to the mixed row set', () => {
    const rows = seedRows({ userId: USER_ID, now: NOW, scenario: 'mixed', encrypt });
    const tables = rows.map((row) => row.table);

    expect(tables).toEqual([
      'personas',
      'social_accounts',
      'social_accounts',
      'social_accounts',
      'social_accounts',
      'persona_default_accounts',
      'persona_default_accounts',
      'persona_default_accounts',
      'persona_default_accounts',
      'schedules',
      'schedules',
      'scheduled_posts',
      'scheduled_posts',
    ]);
    expect(mixedAccountRow(USER_ID, NOW, encrypt).body).toMatchObject({
      id: SEED_MIXED_ACCOUNT_ID,
      provider: 'instagram',
      provider_account_id: SEED_MIXED_ACCOUNT.accountId,
    });
    expect(mixedBindingRow().body).toMatchObject({ provider: 'instagram' });
    expect(mixedScheduleRow(USER_ID).body).toMatchObject({
      id: SEED_MIXED_SCHEDULE_ID,
      providers: ['youtube', 'instagram'],
      instagram_account_ids: [SEED_MIXED_ACCOUNT.accountId],
      facebook_account_ids: [],
      fanvue_account_ids: [],
    });
    expect(tables.filter((table) => table === 'scheduled_posts')).toHaveLength(2);
  });

  it('builds the whole idempotent row set for one scenario', () => {
    const rows = seedRows({ userId: USER_ID, now: NOW, scenario: 'delete', encrypt });
    expect(rows.map((row) => row.table)).toEqual([
      'personas',
      'social_accounts',
      'social_accounts',
      'social_accounts',
      'persona_default_accounts',
      'persona_default_accounts',
      'persona_default_accounts',
      'schedules',
      'scheduled_posts',
      'scheduled_posts',
    ]);
    expect(rows.at(-1)?.table).toBe('scheduled_posts');
    expect(scenarioSlotRow({ userId: USER_ID, now: NOW, scenario: 'delete', encrypt }).body.id).toBe(
      seedScenarioOf('delete').slotId,
    );
  });

  it('gives every seeded row a canonical UUID, because the id columns are uuid in Postgres', () => {
    const declared = [
      SEED_PERSONA_ID,
      SEED_SCHEDULE_ID,
      SEED_KEEPER_SLOT_ID,
      SEED_MIXED_SCHEDULE_ID,
      SEED_MIXED_ACCOUNT_ID,
      ...SEED_ACCOUNTS.map((account) => account.id),
      ...seedScenarioNames().map((scenario) => seedScenarioOf(scenario).slotId),
    ];
    expect(new Set(declared).size).toBe(declared.length);
    for (const scenario of seedScenarioNames()) {
      const ids = seedRows({ userId: USER_ID, now: NOW, scenario, encrypt }).flatMap((row) => idsOf(row.body));
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(declared).toContain(id);
        expect(id).toMatch(UUID_PATTERN);
      }
    }
  });

  it('fills every schedule account column, because each one is NOT NULL', () => {
    const body = scheduleRow(USER_ID).body;
    const empty = Object.values(SCHEDULE_ACCOUNT_COLUMNS).filter((column) => !Array.isArray(body[column]));
    expect(empty).toEqual([]);
    expect(body.times).toEqual([]);
  });

  it('seeds the mixed post with the uploaded youtube item and the account the alarm publishes', () => {
    const row = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario: 'mixed', encrypt });
    const slotAt = new Date(NOW.getTime() + SEED_MIXED_LEAD_MS).toISOString();

    expect(row.body).toMatchObject({ schedule_id: SEED_MIXED_SCHEDULE_ID, slot_at: slotAt, status: 'ready' });
    const outcomes = outcomesOf(row.body);
    expect(outcomes.map((outcome) => outcome.provider)).toEqual(['youtube', SEED_MIXED_ACCOUNT.provider]);
    expect(outcomes[1]).toMatchObject({
      accountId: SEED_MIXED_ACCOUNT.accountId,
      video: '',
      status: 'scheduled_pending',
    });
    expect(outcomes[1]).not.toHaveProperty('nextEventAt');
  });

  it('writes the mixed rows exactly as the publisher and the seed write them', () => {
    const row = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario: 'mixed', encrypt });
    const slotAt = new Date(NOW.getTime() + SEED_MIXED_LEAD_MS).toISOString();
    const [seededYoutube, seededInstagram] = loadOutcomes(row.body.publish_outcomes);
    const youtube = SEED_ACCOUNTS.find((account) => account.provider === 'youtube');
    if (youtube === undefined) throw new Error('the native seed has no youtube account');
    const uploaded = blankOutcome('youtube', youtube.accountId, 'e2e-native-video', 1);
    applyNativeUpload(uploaded, {
      network: 'youtube',
      publishAt: new Date(slotAt),
      slotAt,
      now: NOW,
      source: { videoId: youtube.remoteId },
    });
    const { placeholders } = seedSlotOutcomes({
      slot: { status: 'ready', slotAt, mediaKind: 'upload', mediaStored: true, outcomes: [] },
      accounts: [{ provider: SEED_MIXED_ACCOUNT.provider, accountId: SEED_MIXED_ACCOUNT.accountId }],
      now: NOW,
    });

    expect(seededYoutube).toEqual(uploaded);
    expect(seededInstagram).toEqual(placeholders[0]);
  });

  it('stores one media reference per slot, because an upload reference is unique while the slot is ready', () => {
    const refs = seedScenarioNames().map((scenario) => {
      const keeper = keeperSlotRow(USER_ID, NOW).body.media_ref;
      const slot = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario, encrypt }).body.media_ref;
      expect(keeper).not.toBe(slot);
      return slot;
    });
    expect(new Set(refs).size).toBe(refs.length);
  });

  it('leaves each native account the same next event the publisher computes', () => {
    for (const scenario of seedScenarioNames().filter((name) => name !== 'access-lapse' && name !== 'mixed')) {
      const body = scenarioSlotRow({ userId: USER_ID, now: NOW, scenario, encrypt }).body;
      const outcomes = loadOutcomes(body.publish_outcomes);
      expect(outcomes).toHaveLength(SEED_ACCOUNTS.length);
      for (const outcome of outcomes) {
        const expected = nextEventAtOf(outcome, String(body.slot_at), NOW);
        expect(outcome.nextEventAt).toBe(expected?.toISOString());
      }
    }
  });
});
