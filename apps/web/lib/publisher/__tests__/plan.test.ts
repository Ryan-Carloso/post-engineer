import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SOCIAL_PROVIDERS, PUBLISH_ACCOUNT_FIELDS, SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import type { AccountPublishLimits } from '@/lib/publisher/account-limits';
import {
  AccountNotBoundError,
  PublishPlanError,
  buildProviderPlan,
  loadPlanAccountLimits,
  publishMediaChoice,
  validatePublishPlan,
} from '@/lib/publisher/plan';
import { emptyAccountIds, makeSchedule } from './helpers';

function scheduleFor(provider: string, extra: Partial<ReturnType<typeof makeSchedule>> = {}) {
  return makeSchedule({
    providers: [provider],
    accountIds: { ...emptyAccountIds(), [provider]: ['acc-1', 'acc-2'] },
    pinterestBoardId: 'board-1',
    ...extra,
  });
}

function field(plan: ReturnType<typeof buildProviderPlan>, name: string): string | undefined {
  return plan.fields.find(([key]) => key === name)?.[1];
}

describe('publishMediaChoice', () => {
  it('defaults a missing image content type to JPEG and keeps a known one', () => {
    expect(publishMediaChoice('image', null)).toEqual({ kind: 'image', contentType: 'image/jpeg' });
    expect(publishMediaChoice('image', undefined)).toEqual({ kind: 'image', contentType: 'image/jpeg' });
    expect(publishMediaChoice('image', 'image/png')).toEqual({ kind: 'image', contentType: 'image/png' });
  });

  it('derives the upload kind from its content type and ignores uploads without one', () => {
    expect(publishMediaChoice('upload', 'video/mp4')).toEqual({ kind: 'video', contentType: 'video/mp4' });
    expect(publishMediaChoice('upload', 'image/png')).toEqual({ kind: 'image', contentType: 'image/png' });
    expect(publishMediaChoice('upload', null)).toBeNull();
    expect(publishMediaChoice(null, null)).toBeNull();
  });

  it('keeps the text kind for text-only providers', () => {
    expect(publishMediaChoice('text', null)).toEqual({ kind: 'text', contentType: null });
  });

  it('rejects an upload whose content type is neither image nor video', () => {
    expect(() => publishMediaChoice('upload', 'application/pdf')).toThrow(PublishPlanError);
    expect(() => publishMediaChoice('upload', 'application/pdf')).toThrow('unsupported media type: application/pdf');
    expect(() => publishMediaChoice('upload', 'application/octet-stream')).toThrow(
      'unsupported media type: application/octet-stream',
    );
  });
});

describe('buildProviderPlan', () => {
  it('youtube uses the slot title, the agent description, tags from the title and public privacy', () => {
    const plan = buildProviderPlan('youtube', 'Porto in one minute', scheduleFor('youtube'), ' A guide ');
    expect(field(plan, 'title')).toBe('Porto in one minute');
    expect(field(plan, 'description')).toBe('A guide');
    expect(field(plan, 'tags')).toBe('porto,one,minute');
    expect(field(plan, 'privacyStatus')).toBe('public');
    expect(field(plan, 'aiLabel')).toBe('false');
    expect(plan.fields.filter(([key]) => key === 'accountIds')).toEqual([
      ['accountIds', 'acc-1'],
      ['accountIds', 'acc-2'],
    ]);
  });

  it('truncates the youtube title to 100 characters', () => {
    const plan = buildProviderPlan('youtube', 'x'.repeat(150), scheduleFor('youtube'), 'copy');
    expect(field(plan, 'title')).toHaveLength(100);
  });

  it('carries the persona AI label on the networks that take one', () => {
    const schedule = scheduleFor('instagram', { aiLabel: true });
    expect(field(buildProviderPlan('instagram', 't', schedule, 'copy'), 'aiLabel')).toBe('true');
  });

  it('instagram truncates the caption to 2200 characters', () => {
    const plan = buildProviderPlan('instagram', 't', scheduleFor('instagram'), 'y'.repeat(3000));
    expect(field(plan, 'caption')).toHaveLength(2200);
  });

  it.each([
    ['linkedin', 3000],
    ['threads', 500],
    ['facebook', 63206],
    ['telegram', 1024],
  ] as const)('%s truncates the caption to %i characters', (provider, limit) => {
    const plan = buildProviderPlan(provider, 't', scheduleFor(provider), 'z'.repeat(limit + 50));
    expect(field(plan, 'caption')).toHaveLength(limit);
  });

  it('bluesky truncates to 300 graphemes with an ellipsis', () => {
    const plan = buildProviderPlan('bluesky', 't', scheduleFor('bluesky'), 'b'.repeat(400));
    const caption = field(plan, 'caption') ?? '';
    expect(Array.from(caption)).toHaveLength(300);
    expect(caption.endsWith('…')).toBe(true);
  });

  it('pinterest sends the board, the title and description limits', () => {
    const plan = buildProviderPlan('pinterest', 'p'.repeat(150), scheduleFor('pinterest'), 'd'.repeat(900));
    expect(field(plan, 'boardId')).toBe('board-1');
    expect(field(plan, 'title')).toHaveLength(100);
    expect(field(plan, 'description')).toHaveLength(800);
  });

  it('rumble and fanvue use the agent description and cap the title', () => {
    expect(field(buildProviderPlan('rumble', 'r'.repeat(150), scheduleFor('rumble'), 'copy'), 'title')).toHaveLength(100);
    const fanvue = buildProviderPlan('fanvue', 'f', scheduleFor('fanvue'), 'q'.repeat(900));
    expect(field(fanvue, 'description')).toHaveLength(800);
  });

  it('3speak sends the caption without a cap', () => {
    const plan = buildProviderPlan('3speak', 't', scheduleFor('3speak'), 'c'.repeat(5000));
    expect(field(plan, 'caption')).toHaveLength(5000);
  });

  it('accepts Mastodon copy within the account limits and rejects it over the limit', () => {
    const limits = {
      'acc-1': { maxCharacters: 500, charactersReservedPerUrl: 23 },
      'acc-2': { maxCharacters: 800, charactersReservedPerUrl: 23 },
    };
    expect(field(buildProviderPlan('mastodon', 't', scheduleFor('mastodon'), 'x'.repeat(500), null, {}, null, limits), 'caption')).toHaveLength(500);
    expect(() =>
      buildProviderPlan('mastodon', 't', scheduleFor('mastodon'), 'x'.repeat(501), null, {}, null, limits),
    ).toThrow('mastodon publish description exceeds the 500-character limit for account acc-1');
  });

  it('rejects Mastodon when an account has no limit entry', () => {
    expect(() =>
      buildProviderPlan('mastodon', 't', scheduleFor('mastodon'), 'copy', null, {}, null, {
        'acc-1': { maxCharacters: 500, charactersReservedPerUrl: 23 },
      }),
    ).toThrow('mastodon publish limits are unavailable for account acc-2');
  });

  it('puts the account ids under the handler field of every provider', () => {
    for (const provider of SOCIAL_PROVIDERS) {
      const mastodonLimits = Object.fromEntries(
        ['acc-1', 'acc-2'].map((accountId) => [accountId, { maxCharacters: 500, charactersReservedPerUrl: 23 }]),
      );
      const plan = buildProviderPlan(provider, 'Some title here', scheduleFor(provider), 'copy', null, {}, null, mastodonLimits);
      expect(plan.fields.filter(([key]) => key === PUBLISH_ACCOUNT_FIELDS[provider]).map(([, id]) => id)).toEqual([
        'acc-1',
        'acc-2',
      ]);
      expect(SCHEDULE_ACCOUNT_COLUMNS[provider]).toBeTypeOf('string');
    }
  });

  it('uses only the accounts it is told to publish to', () => {
    const plan = buildProviderPlan('youtube', 'Porto', scheduleFor('youtube'), 'copy', ['acc-2']);
    expect(plan.accountIds).toEqual(['acc-2']);
  });

  it('falls back to the schedule accounts when the placeholder account is the only one', () => {
    const plan = buildProviderPlan('youtube', 'Porto', scheduleFor('youtube'), 'copy', ['']);
    expect(plan.accountIds).toEqual(['acc-1', 'acc-2']);
  });

  it('fails loudly on a blank description', () => {
    expect(() => buildProviderPlan('youtube', 'Porto', scheduleFor('youtube'), '   ')).toThrow(
      'slot has no video description: the agent must send one',
    );
  });

  it('rejects an unsupported provider', () => {
    expect(() => buildProviderPlan('myspace', 'Porto', scheduleFor('youtube'), 'copy')).toThrow(
      'unsupported schedule provider: myspace',
    );
  });

  it('rejects a provider with no accounts', () => {
    const schedule = makeSchedule({ providers: ['bluesky'], accountIds: emptyAccountIds() });
    expect(() => buildProviderPlan('bluesky', 'Porto', schedule, 'copy')).toThrow(
      'bluesky publish requires at least one account id',
    );
  });

  it('rejects youtube without a title or without tags', () => {
    expect(() => buildProviderPlan('youtube', '   ', scheduleFor('youtube'), 'copy')).toThrow(
      'youtube publish requires a non-empty title',
    );
    expect(() => buildProviderPlan('youtube', '!!!', scheduleFor('youtube'), 'copy')).toThrow(
      'youtube publish requires at least one tag',
    );
  });

  it('hashnode keeps the exact title and Markdown without truncating and rejects over-limit text', () => {
    const plan = buildProviderPlan(
      'hashnode',
      'x'.repeat(250),
      scheduleFor('hashnode'),
      'y'.repeat(1000),
    );
    expect(field(plan, 'title')).toHaveLength(250);
    expect(field(plan, 'contentMarkdown')).toHaveLength(1000);
    expect(field(plan, 'title')).toBe('x'.repeat(250));
    expect(() =>
      buildProviderPlan('hashnode', 'x'.repeat(251), scheduleFor('hashnode'), 'copy'),
    ).toThrow('hashnode publish title exceeds the 250-character limit');
    expect(() =>
      buildProviderPlan('hashnode', 'Title', scheduleFor('hashnode'), 'z'.repeat(100001)),
    ).toThrow('hashnode publish text exceeds the 100000-character limit');
  });

  it('hashnode requires a non-empty title', () => {
    expect(() => buildProviderPlan('hashnode', '   ', scheduleFor('hashnode'), 'copy')).toThrow(
      'hashnode publish requires a non-empty title',
    );
  });

  it('hashnode accepts a JPEG/PNG cover image and rejects video media at entry', () => {
    const schedule = scheduleFor('hashnode');
    const image = buildProviderPlan('hashnode', 'Title', schedule, 'copy', null, {
      media: { kind: 'image', contentType: 'image/png', sizeBytes: 1024 },
    });
    expect(field(image, 'title')).toBe('Title');
    expect(() =>
      buildProviderPlan('hashnode', 'Title', schedule, 'copy', null, {
        media: { kind: 'video', contentType: 'video/mp4', sizeBytes: 1024 },
      }),
    ).toThrow('hashnode cannot publish video media');
  });

  it('hashnode rejects a cover image over the 8 MB product limit', () => {
    expect(() =>
      buildProviderPlan('hashnode', 'Title', scheduleFor('hashnode'), 'copy', null, {
        media: { kind: 'image', contentType: 'image/jpeg', sizeBytes: 8 * 1024 * 1024 + 1 },
      }),
    ).toThrow('hashnode publish image media exceeds the 8 MB product limit');
  });

  it('rejects pinterest without a board, rumble and fanvue without a title', () => {
    expect(() => buildProviderPlan('pinterest', 'Porto', scheduleFor('pinterest', { pinterestBoardId: null }), 'copy')).toThrow(
      'pinterest publish requires a board id',
    );
    expect(() => buildProviderPlan('rumble', ' ', scheduleFor('rumble'), 'copy')).toThrow(
      'rumble publish requires a non-empty title',
    );
    expect(() => buildProviderPlan('fanvue', ' ', scheduleFor('fanvue'), 'copy')).toThrow(
      'fanvue publish requires a non-empty title',
    );
  });
});

describe('validatePublishPlan', () => {
  const schedule = scheduleFor('youtube');

  it('accepts accounts bound to the persona', () => {
    expect(() => validatePublishPlan(schedule, 'Porto', 'copy', { youtube: ['acc-1', 'acc-2'] })).not.toThrow();
  });

  it('rejects an account the persona is not bound to, with the dedicated error', () => {
    const run = () => validatePublishPlan(schedule, 'Porto', 'copy', { youtube: ['acc-1'] });
    expect(run).toThrow(AccountNotBoundError);
    expect(run).toThrow('account acc-2 is not bound to persona persona-1: bind it to the persona or remove it from the schedule');
  });

  it('rejects every account when the persona has no bound accounts', () => {
    expect(() => validatePublishPlan(schedule, 'Porto', 'copy', {})).toThrow(AccountNotBoundError);
  });

  it('skips the binding check when no binding is given', () => {
    expect(() => validatePublishPlan(schedule, 'Porto', 'copy', null)).not.toThrow();
  });

  it('rejects a schedule without providers and an unsupported provider', () => {
    expect(() => validatePublishPlan(makeSchedule({ providers: [] }), 'Porto', 'copy', null)).toThrow(
      'at least one publish provider is required',
    );
    expect(() => validatePublishPlan(makeSchedule({ providers: ['myspace'] }), 'Porto', 'copy', null)).toThrow(
      'unsupported publish provider: myspace',
    );
  });

  it('rejects a blank description before anything else', () => {
    expect(() => validatePublishPlan(schedule, 'Porto', '  ', null)).toThrow(PublishPlanError);
  });

  it('rejects non-null media with neither a kind nor a content type', () => {
    expect(() =>
      validatePublishPlan(schedule, 'Porto', 'copy', null, {
        media: { kind: null, contentType: null, sizeBytes: 12 },
      }),
    ).toThrow('youtube publish media is missing its kind or content type');
    expect(() =>
      validatePublishPlan(schedule, 'Porto', 'copy', null, {
        media: { kind: null, contentType: '   ', sizeBytes: 12 },
      }),
    ).toThrow('youtube publish media is missing its kind or content type');
  });

  it('qualifies account publish limits by provider so accounts sharing an id do not collide', () => {
    const accountLimits = {
      'youtube:shared': { maxTextChars: 50, maxImageBytes: 1024, maxVideoBytes: 2048 },
      'bluesky:shared': { maxTextChars: 5, maxImageBytes: 1024, maxVideoBytes: 2048 },
    };
    const twoProviders = makeSchedule({
      providers: ['youtube', 'bluesky'],
      accountIds: { ...emptyAccountIds(), youtube: ['shared'], bluesky: ['shared'] },
    });
    expect(() =>
      validatePublishPlan(twoProviders, 'Porto', 'hello world', null, { accountLimits }),
    ).toThrow('bluesky publish text exceeds the 5-character limit for account shared');
    const youtubeOnly = makeSchedule({
      providers: ['youtube'],
      accountIds: { ...emptyAccountIds(), youtube: ['shared'] },
    });
    expect(() =>
      validatePublishPlan(youtubeOnly, 'Porto', 'hello world', null, { accountLimits }),
    ).not.toThrow();
  });
});

describe('loadPlanAccountLimits', () => {
  it('keys the loaded limits by provider and account id', async () => {
    const rowsByProvider: Record<string, unknown[]> = {
      youtube: [{ provider_account_id: 'shared', account_metadata: { publishLimits: { maxTextChars: 10 } } }],
      bluesky: [{ provider_account_id: 'shared', account_metadata: { publishLimits: { maxTextChars: 300 } } }],
    };
    let provider = '';
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = (column: string, value: string) => {
      if (column === 'provider') provider = value;
      return chain;
    };
    chain.in = async () => ({ data: rowsByProvider[provider] ?? [], error: null });
    const supabase = { from: () => chain } as unknown as SupabaseClient;
    const schedule = makeSchedule({
      providers: ['youtube', 'bluesky'],
      accountIds: { ...emptyAccountIds(), youtube: ['shared'], bluesky: ['shared'] },
    });

    const limits = await loadPlanAccountLimits(supabase, 'user-1', schedule);
    expect(Object.keys(limits).sort()).toEqual(['bluesky:shared', 'youtube:shared']);
    expect(limits['youtube:shared']?.maxTextChars).toBe(10);
    expect(limits['bluesky:shared']?.maxTextChars).toBe(300);
  });
});

describe('account publish limits', () => {
  const limits = (overrides: Partial<AccountPublishLimits>): AccountPublishLimits => ({
    maxTextChars: null,
    maxImageBytes: 10 * 1024 * 1024,
    maxVideoBytes: 100 * 1024 * 1024,
    ...overrides,
  });

  it('rejects text over an account limit and ignores limits keyed for another provider', () => {
    const schedule = scheduleFor('tumblr');
    expect(() => buildProviderPlan('tumblr', 't', schedule, 'hello', null, {
      accountLimits: { 'tumblr:acc-1': limits({ maxTextChars: 4 }) },
    })).toThrow('tumblr publish text exceeds the 4-character limit for account acc-1');
    expect(() => buildProviderPlan('tumblr', 't', schedule, 'hello', null, {
      accountLimits: { 'instagram:acc-1': limits({ maxTextChars: 4 }) },
    })).not.toThrow();
  });

  it('rejects media over an account media limit', () => {
    expect(() => buildProviderPlan('instagram', 't', scheduleFor('instagram'), 'copy', null, {
      media: { kind: 'image', contentType: 'image/png', sizeBytes: 11 },
      accountLimits: { 'instagram:acc-1': limits({ maxImageBytes: 10 }) },
    })).toThrow(/limit for account acc-1/);
  });

  it('checks the account text limit against the caption the provider actually sends', () => {
    const raw = 'b'.repeat(500);
    expect(() => buildProviderPlan('bluesky', 't', scheduleFor('bluesky'), raw, null, {
      accountLimits: { 'bluesky:acc-1': limits({ maxTextChars: 300 }) },
    })).not.toThrow();
    expect(() => buildProviderPlan('bluesky', 't', scheduleFor('bluesky'), raw, null, {
      accountLimits: { 'bluesky:acc-1': limits({ maxTextChars: 200 }) },
    })).toThrow('bluesky publish text exceeds the 200-character limit for account acc-1');
    expect(() => buildProviderPlan('telegram', 't', scheduleFor('telegram'), 'x'.repeat(1500), null, {
      accountLimits: { 'telegram:acc-1': limits({ maxTextChars: 1024 }) },
    })).not.toThrow();
    expect(() => buildProviderPlan('telegram', 't', scheduleFor('telegram'), 'x'.repeat(1500), null, {
      accountLimits: { 'telegram:acc-2': limits({ maxTextChars: 1023 }) },
    })).toThrow('telegram publish text exceeds the 1023-character limit for account acc-2');
  });
});


describe('buildProviderPlan Blogger', () => {
  it('builds a text plan with the trimmed title, description and blogger account ids', () => {
    const plan = buildProviderPlan('blogger', '  Porto notes  ', scheduleFor('blogger'), ' <p>Hello</p> ');
    expect(plan.fields).toEqual([
      ['title', 'Porto notes'],
      ['description', '<p>Hello</p>'],
      ['bloggerAccountIds', 'acc-1'],
      ['bloggerAccountIds', 'acc-2'],
    ]);
    expect(plan.fields.find(([key]) => key === 'tags')).toBeUndefined();
    expect(plan.fields.find(([key]) => key === 'aiLabel')).toBeUndefined();
  });

  it('rejects a Blogger post without a title or accounts', () => {
    expect(() => buildProviderPlan('blogger', '   ', scheduleFor('blogger'), 'copy')).toThrow(
      'blogger publish requires a non-empty title',
    );
    expect(() =>
      buildProviderPlan('youtube', 'Title', scheduleFor('youtube'), 'copy', null, {}, publishMediaChoice('text', null)),
    ).toThrow('youtube cannot publish text media: choose a different media or provider');
    const noAccounts = makeSchedule({ providers: ['blogger'], accountIds: emptyAccountIds() });
    expect(() => buildProviderPlan('blogger', 'Title', noAccounts, 'copy')).toThrow(
      'blogger publish requires at least one account id',
    );
  });
});
