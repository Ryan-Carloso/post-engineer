import { describe, expect, it } from 'vitest';
import { GetPostResponseSchema, SlotDetailSchema } from '@/lib/contracts/posts';

const SLOT = {
  id: 'slot-1',
  scheduleId: 'sched-1',
  slotAt: '2026-12-11T18:00:00.000Z',
  status: 'ready',
  title: 'Myth busting',
  description: null,
  error: null,
  publishedAt: null,
  publishLinks: [],
  userNotices: [],
  providerFailures: [],
  firstComment: null,
  commentWarnings: [],
  postUrl: null,
  retry: null,
};

const SCHEDULE = {
  id: 'sched-1',
  personaId: 'persona-1',
  providers: ['youtube'],
  youtubeAccountIds: ['acct-1'],
  instagramAccountIds: [],
  linkedinAccountIds: [],
  blueskyAccountIds: [],
  threadsAccountIds: [],
  facebookAccountIds: [],
  pinterestAccountIds: [],
  pinterestBoardId: null,
  threespeakAccountIds: [],
  rumbleAccountIds: [],
  fanvueAccountIds: [],
  telegramAccountIds: [],
  tumblrAccountIds: [], ghostAccountIds: [],
  wordpressAccountIds: [],
  bloggerAccountIds: [], devtoAccountIds: [],
  mastodonAccountIds: [],
  hashnodeAccountIds: [],
  timezone: 'Europe/Lisbon',
  publishMode: 'scheduled' as const,
};

const NATIVE_ACCOUNT = {
  provider: 'youtube',
  accountId: 'acct-1',
  accountLabel: 'Europa Na Estrada',
  status: 'out_of_sync',
  publishAt: '2026-12-11T18:00:00.000Z',
  remoteUrl: 'https://youtu.be/vid-1',
  outOfSyncReason: 'the network refused the edit',
  canResync: true,
};

function detail(nativeAccounts: unknown) {
  return {
    slot: SLOT,
    schedule: SCHEDULE,
    persona: null,
    prompt: null,
    script: null,
    metrics: [],
    nativeAccounts,
  };
}

describe('nativeAccounts contract', () => {
  it('pins the read shape of a native account on the post detail', () => {
    const parsed = SlotDetailSchema.safeParse(detail([NATIVE_ACCOUNT]));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.nativeAccounts).toEqual([NATIVE_ACCOUNT]);
  });

  it('stays optional so an older route answer still parses', () => {
    expect(SlotDetailSchema.safeParse(detail(undefined)).success).toBe(true);
    expect(SlotDetailSchema.safeParse(detail([])).success).toBe(true);
  });

  it('keeps the post description and prompt facts returned by the detail routes', () => {
    const prompt = { slug: 'my-skill', title: 'My Skill', version: 2, hash: null, source: 'user' as const };
    const parsed = SlotDetailSchema.safeParse({
      ...detail([]),
      slot: { ...SLOT, description: 'Edited outside.' },
      prompt,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.slot.description).toBe('Edited outside.');
    expect(parsed.data?.prompt).toEqual(prompt);
    const post = GetPostResponseSchema.safeParse({
      success: true,
      ...detail([]),
      slot: { ...SLOT, description: 'Edited outside.' },
      prompt,
    });
    expect(post.success).toBe(true);
    expect(post.data?.slot.description).toBe('Edited outside.');
    expect(post.data?.prompt).toEqual(prompt);
  });

  it('rejects a network that does not schedule on its own side', () => {
    expect(SlotDetailSchema.safeParse(detail([{ ...NATIVE_ACCOUNT, provider: 'instagram' }])).success).toBe(false);
  });

  it('rejects an unknown native status', () => {
    expect(SlotDetailSchema.safeParse(detail([{ ...NATIVE_ACCOUNT, status: 'published' }])).success).toBe(false);
  });

  it('requires a label, a publish time and the resync flag', () => {
    const { accountLabel, ...withoutLabel } = NATIVE_ACCOUNT;
    expect(accountLabel).toBe('Europa Na Estrada');
    expect(SlotDetailSchema.safeParse(detail([withoutLabel])).success).toBe(false);
    expect(SlotDetailSchema.safeParse(detail([{ ...NATIVE_ACCOUNT, canResync: 'yes' }])).success).toBe(false);
    expect(SlotDetailSchema.safeParse(detail([{ ...NATIVE_ACCOUNT, publishAt: undefined }])).success).toBe(false);
  });

  it('carries nativeAccounts through GET /api/posts/[id]', () => {
    const parsed = GetPostResponseSchema.safeParse({ success: true, ...detail([NATIVE_ACCOUNT]) });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.nativeAccounts?.[0]).toMatchObject({ provider: 'youtube', canResync: true });
  });
});
