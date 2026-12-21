import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  buildProviderPlanWithAccounts,
  loadMastodonAccountLimits,
  loadMastodonAccountLimitsForAccounts,
  loadMastodonTextLimits,
  loadMastodonTextLimitsForAccounts,
  mastodonTextLimitsOf,
  validateMastodonMediaAgainstAccounts,
  validateMastodonMediaLimitsForAccounts,
  validatePublishPlanWithAccounts,
  type MastodonLimitsByAccount,
} from '@/lib/publisher/mastodon-limits';
import {
  MASTODON_DEFAULT_MAX_CHARACTERS,
  MASTODON_DEFAULT_URL_RESERVED,
  defaultMastodonLimits,
  type MastodonLimits,
} from '@/lib/mastodon-text';
import { AccountNotBoundError, PublishPlanError } from '@/lib/publisher/plan';
import { emptyAccountIds, makeSchedule } from './helpers';

function fakeSupabase(
  rows: unknown[] = [],
  error: { message: string } | null = null,
): { client: SupabaseClient; calls: Array<{ table: string; selects: string[]; eqs: unknown[][]; ins: unknown[][] }> } {
  const calls: Array<{ table: string; selects: string[]; eqs: unknown[][]; ins: unknown[][] }> = [];
  const client = {
    from(table: string) {
      const record = { table, selects: [] as string[], eqs: [] as unknown[][], ins: [] as unknown[][] };
      calls.push(record);
      const chain = {
        select(columns: string) {
          record.selects.push(columns);
          return chain;
        },
        eq(column: string, value: unknown) {
          record.eqs.push([column, value]);
          return chain;
        },
        in(column: string, values: unknown[]) {
          record.ins.push([column, values]);
          return Promise.resolve({ data: rows, error });
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

function limits(overrides: Partial<MastodonLimits> = {}): MastodonLimits {
  return { ...defaultMastodonLimits(), ...overrides };
}

describe('loadMastodonAccountLimits', () => {
  it('returns an empty map without querying when there are no account ids', async () => {
    const { client, calls } = fakeSupabase();
    await expect(loadMastodonAccountLimits(client, null, ['', ''])).resolves.toEqual({});
    expect(calls).toHaveLength(0);
  });

  it('queries the Mastodon rows scoped to the owner and parses metadata limits', async () => {
    const { client, calls } = fakeSupabase([
      {
        provider_account_id: 'mastodon.social:1',
        account_metadata: {
          max_characters: 800,
          characters_reserved_per_url: 30,
          max_media_attachments: 6,
          image_size_limit: 1024,
          video_size_limit: 2048,
          description_limit: 500,
          supported_mime_types: ['image/png', 'video/mp4'],
        },
      },
    ]);
    const result = await loadMastodonAccountLimits(client, 'user-1', ['mastodon.social:1', 'mastodon.social:1']);
    expect(result).toEqual({
      'mastodon.social:1': {
        maxCharacters: 800,
        charactersReservedPerUrl: 30,
        maxMediaAttachments: 6,
        imageSizeLimit: 1024,
        videoSizeLimit: 2048,
        descriptionLimit: 500,
        supportedMimeTypes: ['image/png', 'video/mp4'],
      },
    });
    expect(calls[0]?.table).toBe('social_accounts');
    expect(calls[0]?.selects[0]).toBe('provider_account_id, account_metadata');
    expect(calls[0]?.eqs).toEqual([
      ['user_id', 'user-1'],
      ['provider', 'mastodon'],
    ]);
    expect(calls[0]?.ins).toEqual([['provider_account_id', ['mastodon.social:1']]]);
  });

  it('defaults malformed metadata fields to the product limits', async () => {
    const { client } = fakeSupabase([
      { provider_account_id: 'known:1', account_metadata: { max_characters: 'bad' } },
      { provider_account_id: '', account_metadata: {} },
      { provider_account_id: 'known:2', account_metadata: null },
    ]);
    const result = await loadMastodonAccountLimits(client, 'user-1', ['known:1', 'known:2']);
    expect(result['known:1']).toEqual(defaultMastodonLimits());
    expect(result['known:2']).toEqual(defaultMastodonLimits());
    expect(result['known:1']?.maxCharacters).toBe(MASTODON_DEFAULT_MAX_CHARACTERS);
  });

  it('fails closed when a requested account row is missing', async () => {
    const { client } = fakeSupabase([{ provider_account_id: 'known:1', account_metadata: {} }]);
    await expect(loadMastodonAccountLimits(client, 'user-1', ['known:1', 'missing:9'])).rejects.toThrow(
      'mastodon publish limits are unavailable for account missing:9',
    );
  });

  it('fails closed without querying when the owner is missing or blank', async () => {
    const { client, calls } = fakeSupabase([{ provider_account_id: 'a:1', account_metadata: {} }]);
    await expect(loadMastodonAccountLimits(client, null, ['a:1'])).rejects.toBeInstanceOf(PublishPlanError);
    await expect(loadMastodonAccountLimits(client, '   ', ['a:1'])).rejects.toThrow(
      'mastodon publish limits are unavailable: the account owner is missing',
    );
    expect(calls).toHaveLength(0);
  });

  it('throws when the limits query fails', async () => {
    const { client } = fakeSupabase([], { message: 'db down' });
    await expect(loadMastodonAccountLimits(client, 'user-1', ['a:1'])).rejects.toThrow(
      'Failed to load Mastodon account limits: db down',
    );
  });
});

describe('loadMastodonAccountLimitsForAccounts', () => {
  it('skips the query unless Mastodon is a selected provider', async () => {
    const { client, calls } = fakeSupabase();
    await expect(
      loadMastodonAccountLimitsForAccounts(client, 'user-1', ['youtube'], { mastodon: ['a:1'] }),
    ).resolves.toEqual({});
    expect(calls).toHaveLength(0);
  });

  it('loads only the Mastodon accounts when Mastodon is selected', async () => {
    const { client, calls } = fakeSupabase([{ provider_account_id: 'a:1', account_metadata: { max_characters: 700 } }]);
    const result = await loadMastodonAccountLimitsForAccounts(client, 'user-1', ['mastodon'], {
      youtube: ['yt-1'],
      mastodon: ['a:1'],
    });
    expect(result['a:1']?.maxCharacters).toBe(700);
    expect(calls[0]?.eqs).toEqual([
      ['user_id', 'user-1'],
      ['provider', 'mastodon'],
    ]);
    expect(calls[0]?.ins).toEqual([['provider_account_id', ['a:1']]]);
  });

  it('treats a missing account list as an empty selection', async () => {
    const { client, calls } = fakeSupabase();
    await expect(loadMastodonAccountLimitsForAccounts(client, 'user-1', ['mastodon'], {})).resolves.toEqual({});
    expect(calls).toHaveLength(0);
  });
});

describe('text limit helpers', () => {
  it('derives the text limits from the full account limits', async () => {
    const accountLimits: MastodonLimitsByAccount = {
      a1: limits({ maxCharacters: 900, charactersReservedPerUrl: 40 }),
      a2: limits(),
    };
    expect(mastodonTextLimitsOf(accountLimits)).toEqual({
      a1: { maxCharacters: 900, charactersReservedPerUrl: 40 },
      a2: { maxCharacters: MASTODON_DEFAULT_MAX_CHARACTERS, charactersReservedPerUrl: MASTODON_DEFAULT_URL_RESERVED },
    });
  });

  it('loads text limits directly and through providers', async () => {
    const { client } = fakeSupabase([{ provider_account_id: 'a1', account_metadata: { max_characters: 1000 } }]);
    await expect(loadMastodonTextLimits(client, 'user-1', ['a1'])).resolves.toEqual({
      a1: { maxCharacters: 1000, charactersReservedPerUrl: MASTODON_DEFAULT_URL_RESERVED },
    });
    await expect(
      loadMastodonTextLimitsForAccounts(client, 'user-1', ['youtube'], { mastodon: ['a1'] }),
    ).resolves.toEqual({});
  });
});

describe('validateMastodonMediaLimitsForAccounts', () => {
  const accounts = ['a1'];
  const accountLimits: MastodonLimitsByAccount = { a1: limits() };

  it('accepts an empty account list and valid media', () => {
    expect(() =>
      validateMastodonMediaLimitsForAccounts([], accountLimits, { contentType: 'video/mp4', sizeBytes: 100 }),
    ).not.toThrow();
    expect(() =>
      validateMastodonMediaLimitsForAccounts(accounts, accountLimits, { contentType: 'image/png', sizeBytes: 100 }),
    ).not.toThrow();
  });

  it('rejects accounts with unknown limits', () => {
    expect(() =>
      validateMastodonMediaLimitsForAccounts(['missing'], accountLimits, { contentType: 'video/mp4', sizeBytes: 100 }),
    ).toThrow('mastodon publish media limits are unavailable for account missing');
  });

  it('rejects unsupported product media types and instance media types', () => {
    expect(() =>
      validateMastodonMediaLimitsForAccounts(accounts, accountLimits, { contentType: 'image/gif', sizeBytes: 10 }),
    ).toThrow(/Mastodon accepts a JPEG or PNG image or an MP4 or MOV video/);
    const restricted: MastodonLimitsByAccount = {
      a1: limits({ supportedMimeTypes: ['image/png'] }),
    };
    expect(() =>
      validateMastodonMediaLimitsForAccounts(accounts, restricted, { contentType: 'video/mp4', sizeBytes: 10 }),
    ).toThrow('This Mastodon instance does not accept video/mp4 media.');
  });

  it('rejects media over the instance limit or the product ceiling', () => {
    const small: MastodonLimitsByAccount = { a1: limits({ videoSizeLimit: 1024 }) };
    expect(() =>
      validateMastodonMediaLimitsForAccounts(accounts, small, { contentType: 'video/mp4', sizeBytes: 2048 }),
    ).toThrow(/This Mastodon instance accepts video files up to 1024 bytes/);
    const huge: MastodonLimitsByAccount = { a1: limits({ imageSizeLimit: 100 * 1024 * 1024 }) };
    expect(() =>
      validateMastodonMediaLimitsForAccounts(accounts, huge, { contentType: 'image/png', sizeBytes: 9 * 1024 * 1024 }),
    ).toThrow(/Post Engineer accepts image files up to 8 MB/);
  });
});

describe('validateMastodonMediaAgainstAccounts', () => {
  it('loads limits and validates the media', async () => {
    const { client } = fakeSupabase([
      { provider_account_id: 'a1', account_metadata: { video_size_limit: 1024, supported_mime_types: ['video/mp4'] } },
    ]);
    await expect(
      validateMastodonMediaAgainstAccounts(client, 'user-1', ['a1'], { contentType: 'video/mp4', sizeBytes: 2048 }),
    ).rejects.toBeInstanceOf(PublishPlanError);
    await expect(
      validateMastodonMediaAgainstAccounts(client, 'user-1', ['a1'], { contentType: 'video/mp4', sizeBytes: 512 }),
    ).resolves.toBeUndefined();
  });
});

describe('account-aware plan helpers', () => {
  it('buildProviderPlanWithAccounts rejects copy over the instance limit', async () => {
    const { client } = fakeSupabase([{ provider_account_id: 'a1', account_metadata: { max_characters: 600 } }]);
    const schedule = makeSchedule({
      providers: ['mastodon'],
      accountIds: { ...emptyAccountIds(), mastodon: ['a1'] },
    });
    await expect(
      buildProviderPlanWithAccounts(client, 'mastodon', 'Title', schedule, 'x'.repeat(650)),
    ).rejects.toThrow('mastodon publish description exceeds the 600-character limit for account a1');
    const plan = await buildProviderPlanWithAccounts(
      client,
      'mastodon',
      'Title',
      schedule,
      'x'.repeat(600),
      ['a1'],
    );
    expect(plan.fields).toEqual([
      ['caption', 'x'.repeat(600)],
      ['mastodonAccountIds', 'a1'],
    ]);
  });

  it('buildProviderPlanWithAccounts uses the schedule accounts when onlyAccounts is null', async () => {
    const { client, calls } = fakeSupabase([{ provider_account_id: 'a1', account_metadata: {} }]);
    const schedule = makeSchedule({
      providers: ['mastodon'],
      accountIds: { ...emptyAccountIds(), mastodon: ['a1'] },
    });
    await expect(
      buildProviderPlanWithAccounts(client, 'mastodon', 'Title', schedule, 'x'.repeat(501)),
    ).rejects.toThrow(/500-character limit/);
    expect(calls[0]?.eqs).toEqual([
      ['user_id', 'user-1'],
      ['provider', 'mastodon'],
    ]);
  });

  it('buildProviderPlanWithAccounts rejects a missing Mastodon account row', async () => {
    const { client } = fakeSupabase();
    const schedule = makeSchedule({
      providers: ['mastodon'],
      accountIds: { ...emptyAccountIds(), mastodon: ['missing'] },
    });
    await expect(
      buildProviderPlanWithAccounts(client, 'mastodon', 'Title', schedule, 'short'),
    ).rejects.toThrow('mastodon publish limits are unavailable for account missing');
  });

  it('validatePublishPlanWithAccounts enforces Mastodon limits and persona bindings', async () => {
    const { client } = fakeSupabase([{ provider_account_id: 'a1', account_metadata: { max_characters: 200 } }]);
    const schedule = makeSchedule({
      providers: ['mastodon'],
      personaId: 'persona-1',
      accountIds: { ...emptyAccountIds(), mastodon: ['a1'] },
    });
    await expect(
      validatePublishPlanWithAccounts(client, schedule, 'Title', 'x'.repeat(201), { mastodon: ['a1'] }),
    ).rejects.toThrow(/200-character limit/);
    await expect(
      validatePublishPlanWithAccounts(client, schedule, 'Title', 'short', { mastodon: ['other'] }),
    ).rejects.toBeInstanceOf(AccountNotBoundError);
    await expect(
      validatePublishPlanWithAccounts(client, schedule, 'Title', 'short', { mastodon: ['a1'] }),
    ).resolves.toBeUndefined();
  });
});
