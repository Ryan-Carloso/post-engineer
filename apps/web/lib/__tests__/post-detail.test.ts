import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSlotPost, personaScopeOf } from '../post-detail';
import { createSupabaseServiceClient } from '../supabase/service';
import { logger } from '../logger';
import { liveCountsForPosts, youtubeSeriesFor } from '@/lib/metrics/live-counts-store';

vi.mock('@/lib/storage/r2-objects', () => ({
  deleteR2Object: vi.fn(),
  getR2Object: vi.fn(),
  headR2Object: vi.fn(async () => null),
  presignR2Put: vi.fn(),
  readR2ObjectStart: vi.fn(),
}));
vi.mock('../supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

vi.mock('../publish-links', () => ({
  resolvePublishLinks: vi.fn(() => []),
}));

vi.mock('@/lib/metrics/live-counts-store', () => ({
  liveCountsForPosts: vi.fn(async () => []),
  youtubeSeriesFor: vi.fn(async () => []),
}));

vi.mock('../logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

const PGRST116 = { code: 'PGRST116', message: 'zero rows' };

function chain(result: { data: unknown; error: unknown }) {
  const single = vi.fn(async () => result);
  const maybeSingle = vi.fn(async () => result);
  const limit = vi.fn(async () => result);
  const order = vi.fn(() => ({ limit, order }));
  const eq = vi.fn(() => ({ single, maybeSingle, eq, order, limit }));
  const inFilter = vi.fn(async () => result);
  const select = vi.fn(() => ({ eq, order, in: inFilter }));
  return { select, eq, single, maybeSingle, order, limit, in: inFilter };
}

function mockSupabase(tables: Record<string, { data: unknown; error: unknown }>) {
  const chains: Record<string, ReturnType<typeof chain>> = {};
  const from = vi.fn((table: string) => {
    if (!chains[table]) chains[table] = chain(tables[table] ?? { data: null, error: PGRST116 });
    return chains[table];
  });
  const supabase = { from } as unknown as SupabaseClient;
  return { supabase, from, chains };
}

const SLOT_ROW = {
  id: 'slot-1',
  schedule_id: 'sched-1',
  slot_at: '2026-10-18T10:00:00.000Z',
  status: 'ready',
  title: 'myth busting',
  error: null,
  published_at: null,
  publish_outcomes: null,
  prompt_version_id: null,
  first_comment: null,
};

const SCHEDULE_ROW = {
  id: 'sched-1',
  persona_id: 'persona-1',
  providers: ['youtube'],
  youtube_account_ids: ['acct-1'],
  instagram_account_ids: [],
  linkedin_account_ids: [],
  bluesky_account_ids: [],
  telegram_account_ids: [],
  tumblr_account_ids: [],
  ghost_account_ids: [],
  wordpress_account_ids: [],
  blogger_account_ids: [],
  mastodon_account_ids: [],
  devto_account_ids: [],
  hashnode_account_ids: [],
  timezone: 'UTC',
  publish_mode: 'scheduled',
};

describe('getSlotPost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('fires the independent lookups together instead of one after another', async () => {
    let releasePersona: (value: unknown) => void = () => {};
    let releaseMetrics: (value: unknown) => void = () => {};
    const personaGate = new Promise((resolve) => { releasePersona = resolve; });
    const metricsGate = new Promise((resolve) => { releaseMetrics = resolve; });
    let metricsStarted = false;

    const from = vi.fn((table: string) => {
      if (table === 'scheduled_posts') {
        return { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { ...SLOT_ROW, status: 'published' }, error: null }) }) }) }) };
      }
      if (table === 'schedules') {
        return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: SCHEDULE_ROW, error: null }) }) }) }) };
      }
      if (table === 'personas') {
        return { select: () => ({ eq: () => ({ single: () => personaGate }) }) };
      }
      if (table === 'post_metrics') {
        metricsStarted = true;
        return { select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: () => metricsGate }) }) }) }) };
      }
      if (table === 'post_metrics_daily') {
        return { select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }) };
      }
      throw new Error(`unexpected table ${table}`);
    });

    const pending = getSlotPost({ from } as unknown as SupabaseClient, 'slot-1', 'user-1', null);
    await vi.waitFor(() => expect(metricsStarted).toBe(true));
    releasePersona({ data: { id: 'persona-1', name: 'Viva Leve' }, error: null });
    releaseMetrics({ data: [], error: null });

    const detail = await pending;
    expect(detail?.persona?.name).toBe('Viva Leve');
  });

  it('returns the full slot detail for the owner', async () => {
    const { supabase, chains } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.id).toBe('slot-1');
    expect(chains['scheduled_posts'].select).toHaveBeenCalledWith(
      'id, schedule_id, slot_at, status, title, description, error, published_at, publish_outcomes, publish_not_before, prompt_version_id, prompt_ref, media_kind, media_ref, media_content_type, first_comment, media_expires_at, thumbnail_upload_id, script_id, dispatch_at, dispatch_set_at'
    );
    expect(chains['schedules'].select).toHaveBeenCalledWith(
      'id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, threads_account_ids, facebook_account_ids, pinterest_account_ids, pinterest_board_id, threespeak_account_ids, rumble_account_ids, fanvue_account_ids, telegram_account_ids, tumblr_account_ids, ghost_account_ids, wordpress_account_ids, blogger_account_ids, mastodon_account_ids, devto_account_ids, hashnode_account_ids, timezone, publish_mode'
    );
    expect(detail?.slot.status).toBe('ready');
    expect(detail?.schedule.publishMode).toBe('scheduled');
    expect(detail?.persona?.name).toBe('Viva Leve');
    expect(detail?.prompt).toBeNull();
    expect(detail).not.toHaveProperty('generation');
    expect(detail?.slot).not.toHaveProperty('progress');
  });

  it('returns the stored thumbnail tags, and none when their read fails', async () => {
    const tags = { face: 'real_person', expression: 'happy', text: 'long', arrow: false, xMark: true, circle: false, background: 'dark' };
    const { supabase, chains } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      post_thumbnail_tags: {
        data: [{ scheduled_post_id: 'slot-1', tags, source: 'agent', updated_at: '2026-12-20T10:00:00Z' }],
        error: null,
      },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.thumbnailTags).toEqual({ tags, source: 'agent', updatedAt: '2026-12-20T10:00:00Z' });
    expect(chains['post_thumbnail_tags'].in).toHaveBeenCalledWith('scheduled_post_id', ['slot-1']);

    const failing = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      post_thumbnail_tags: { data: null, error: { code: '57014', message: 'timeout' } },
    });
    const fallback = await getSlotPost(failing.supabase, 'slot-1', 'user-1', null);
    expect(fallback?.slot.thumbnailTags).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] thumbnail tags lookup failed', expect.objectContaining({ slotId: 'slot-1' }));
  });

  it('marks a ready slot whose wake-up was never set, in wake-up mode', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    const { supabase } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, dispatch_set_at: null }, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });

    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);

    expect(detail?.slot.dispatch).toEqual({ scheduled: false, nativeYouTubeAt: null });
  });

  it('marks a ready slot whose wake-up was confirmed as scheduled', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    const { supabase } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, dispatch_set_at: '2026-10-18T09:40:00.000Z' }, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });

    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);

    expect(detail?.slot.dispatch).toEqual({ scheduled: true, nativeYouTubeAt: null });
  });

  it('reports no wake-up state in interval mode, where the scheduler has no alarms', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, dispatch_set_at: null }, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });

    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);

    expect(detail?.slot.dispatch).toBeUndefined();
  });

  it('returns the signed custom thumbnail of a scheduled and a published YouTube slot', async () => {
    const tables = {
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
      video_uploads: {
        data: { storage_path: 'user-1/direct-uploads/thumb-1.jpg', user_id: 'user-1', status: 'ready' },
        error: null,
      },
    };
    const scheduled = mockSupabase({
      ...tables,
      scheduled_posts: { data: { ...SLOT_ROW, thumbnail_upload_id: 'thumb-1' }, error: null },
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(scheduled.supabase);
    const withStorage = scheduled.supabase as unknown as Record<string, unknown>;
    withStorage.storage = {
      from: () => ({
        createSignedUrl: async () => ({ data: { signedUrl: 'https://signed.test/thumb.jpg' }, error: null }),
      }),
    };
    const detail = await getSlotPost(scheduled.supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.customThumbnailUrl).toBe('https://signed.test/thumb.jpg');
    expect(createSupabaseServiceClient).toHaveBeenCalled();

    const published = mockSupabase({
      ...tables,
      scheduled_posts: { data: { ...SLOT_ROW, status: 'published', thumbnail_upload_id: 'thumb-1' }, error: null },
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(published.supabase);
    const publishedStorage = published.supabase as unknown as Record<string, unknown>;
    publishedStorage.storage = withStorage.storage;
    const publishedDetail = await getSlotPost(published.supabase, 'slot-1', 'user-1', null);
    expect(publishedDetail?.slot.customThumbnailUrl).toBe('https://signed.test/thumb.jpg');
    expect(published.from).toHaveBeenCalledWith('video_uploads');
  });

  it('returns the linked script for the owner and hides a foreign script', async () => {
    const tables = {
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    };
    const owned = mockSupabase({
      ...tables,
      scheduled_posts: { data: { ...SLOT_ROW, script_id: 'script-1' }, error: null },
      video_scripts: {
        data: { id: 'script-1', title: 'Hook title', hook: 'Hook text', status: 'used', persona_id: 'persona-1', user_id: 'user-1' },
        error: null,
      },
    });
    const detail = await getSlotPost(owned.supabase, 'slot-1', 'user-1', null);
    expect(detail?.script).toEqual({ id: 'script-1', title: 'Hook title', hook: 'Hook text', status: 'used' });

    const foreign = mockSupabase({
      ...tables,
      scheduled_posts: { data: { ...SLOT_ROW, script_id: 'script-1' }, error: null },
      video_scripts: {
        data: { id: 'script-1', title: 'Hook title', hook: 'Hook text', status: 'used', persona_id: 'persona-1', user_id: 'someone-else' },
        error: null,
      },
    });
    const foreignDetail = await getSlotPost(foreign.supabase, 'slot-1', 'user-1', null);
    expect(foreignDetail?.script).toBeNull();
  });

  it('hides the script from a persona-scoped key of another persona', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, script_id: 'script-1' }, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
      video_scripts: {
        data: { id: 'script-1', title: 'Hook title', hook: 'Hook text', status: 'in_production', persona_id: 'persona-2', user_id: 'user-1' },
        error: null,
      },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', ['persona-1']);
    expect(detail?.script).toBeNull();
  });

  it('returns per-window metrics for a published slot, marking an uncollected YouTube row', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, status: 'published' }, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
      post_metrics: {
        data: [
          {
            persona_id: 'persona-1', provider: 'youtube', account_id: 'acct-1', external_id: 'vid-1',
            metrics_window: '3d', views: 1200, likes: 40, comments: 5, saves: 2,
            collected_at: '2026-10-19T10:00:00.000Z', analytics_status: 'ok',
            analytics_views: 1000, engaged_views: 640, average_view_percentage: 55, analytics_end_date: '2026-10-18',
          },
          {
            persona_id: 'persona-1', provider: 'youtube', account_id: 'acct-1', external_id: 'vid-2',
            metrics_window: '7d', views: 10, likes: 0, comments: 0, saves: 0,
            collected_at: '2026-10-19T10:00:00.000Z', analytics_status: 'scope_missing',
            analytics_views: null, engaged_views: null, average_view_percentage: null, analytics_end_date: null,
          },
        ],
        error: null,
      },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    const day = detail?.metrics.find((window) => window.window === '3d');
    expect(day?.entries).toHaveLength(1);
    expect(day?.entries[0]).toMatchObject({ provider: 'youtube', views: 1200, stayedToWatchPct: 64, collected: true });
    const week = detail?.metrics.find((window) => window.window === '7d');
    expect(week?.entries[0]?.collected).toBe(false);
    expect(week?.entries[0]?.analyticsStatus).toBe('scope_missing');
  });

  it('returns the live counts and the YouTube daily series for a published slot', async () => {
    const { supabase, from } = mockSupabase({
      scheduled_posts: {
        data: { ...SLOT_ROW, status: 'published', published_at: '2026-10-18T10:00:00.000Z', publish_outcomes: [{ provider: 'youtube' }] },
        error: null,
      },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const live = [{
      postId: 'slot-1', personaId: 'persona-1', provider: 'youtube' as const, accountId: 'yt', externalId: 'vid-1',
      publishedAt: '2026-10-18T10:00:00.000Z', views: 400, likes: 9, comments: 2, saves: null,
      fetchedAt: '2026-10-21T10:00:00.000Z', viewsPerDay: 133.3,
    }];
    vi.mocked(liveCountsForPosts).mockResolvedValueOnce(live);
    vi.mocked(youtubeSeriesFor).mockResolvedValueOnce([{
      target: { postId: 'slot-1', personaId: 'persona-1', publishedAt: '2026-10-18T10:00:00.000Z', provider: 'youtube', accountId: 'yt', externalId: 'vid-1' },
      days: [
        { date: '2026-10-19', views: 100, likes: 3, comments: 1 },
        { date: '2026-10-20', views: 200, likes: 6, comments: 1 },
      ],
      fetchedAt: '2026-10-21T10:00:00.000Z',
    }]);
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.live).toEqual(live);
    expect(detail?.dailyMetrics).toEqual([
      { provider: 'youtube', externalId: 'vid-1', views: 100, likes: 3, comments: 1, saves: null, collectedAt: '2026-10-19T23:59:59.000Z', snapshotDate: '2026-10-19' },
      { provider: 'youtube', externalId: 'vid-1', views: 300, likes: 9, comments: 2, saves: null, collectedAt: '2026-10-20T23:59:59.000Z', snapshotDate: '2026-10-20' },
    ]);
    expect(vi.mocked(liveCountsForPosts).mock.calls[0]?.[2]).toEqual([
      { id: 'slot-1', personaId: 'persona-1', publishedAt: '2026-10-18T10:00:00.000Z', outcomes: [{ provider: 'youtube' }] },
    ]);
    expect(from).not.toHaveBeenCalledWith('post_metrics_daily');
  });

  it('keeps the post readable when the YouTube daily series fails', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, status: 'published', published_at: '2026-10-18T10:00:00.000Z' }, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    vi.mocked(youtubeSeriesFor).mockRejectedValueOnce(new Error('quota'));
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.dailyMetrics).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] YouTube daily series unavailable', { slotId: 'slot-1', error: 'quota' });
  });

  it('reads no live counts for a post that is not published', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.live).toEqual([]);
    expect(liveCountsForPosts).not.toHaveBeenCalled();
  });

  it('returns no custom thumbnail for a non-YouTube slot', async () => {
    const { supabase, from } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, thumbnail_upload_id: 'thumb-1' }, error: null },
      schedules: { data: { ...SCHEDULE_ROW, providers: ['instagram'] }, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.customThumbnailUrl).toBeNull();
    expect(from).not.toHaveBeenCalledWith('video_uploads');
  });

  it('returns the first comment and the comment warnings of the published outcomes', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: {
        data: {
          ...SLOT_ROW,
          status: 'published',
          first_comment: 'Link in bio',
          publish_outcomes: [
            { provider: 'facebook', accountId: 'page-1', status: 'published', warnings: ['FIRST_COMMENT_FAILED'] },
            { provider: 'bluesky', accountId: 'did:plc:a', status: 'published' },
          ],
        },
        error: null,
      },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.firstComment).toBe('Link in bio');
    expect(detail?.slot.commentWarnings).toEqual([
      { provider: 'facebook', accountId: 'page-1', code: 'FIRST_COMMENT_FAILED' },
    ]);
  });

  it('returns the native scheduling state of each account with its account label', async () => {
    const from = vi.fn((table: string) => {
      if (table === 'scheduled_posts') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    ...SLOT_ROW,
                    publish_outcomes: [
                      {
                        provider: 'youtube',
                        accountId: 'acct-1',
                        status: 'pending',
                        native: {
                          network: 'youtube',
                          remoteId: 'vid-1',
                          publishAt: '2026-10-18T10:00:00.000Z',
                          syncedVersion: 2,
                          status: 'out_of_sync',
                          outOfSyncReason: 'the network refused the edit',
                        },
                      },
                    ],
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'schedules') {
        return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: SCHEDULE_ROW, error: null }) }) }) }) };
      }
      if (table === 'personas') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'persona-1', name: 'Viva Leve' }, error: null }) }) }) };
      }
      if (table === 'social_accounts') {
        return {
          select: () => ({
            eq: async () => ({ data: [{ provider_account_id: 'acct-1', account_name: 'Europa Na Estrada' }], error: null }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    });
    const detail = await getSlotPost({ from } as unknown as SupabaseClient, 'slot-1', 'user-1', null);
    expect(detail?.nativeAccounts).toEqual([
      {
        provider: 'youtube',
        accountId: 'acct-1',
        accountLabel: 'Europa Na Estrada',
        status: 'out_of_sync',
        publishAt: '2026-10-18T10:00:00.000Z',
        remoteUrl: null,
        outOfSyncReason: 'the network refused the edit',
        canResync: true,
      },
    ]);
  });

  it('returns no native accounts and skips the account lookup without a scheduled item', async () => {
    const { supabase, from } = mockSupabase({
      scheduled_posts: { data: { ...SLOT_ROW, publish_outcomes: [{ provider: 'youtube', accountId: 'acct-1', status: 'pending' }] }, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.nativeAccounts).toEqual([]);
    expect(from).not.toHaveBeenCalledWith('social_accounts');
  });

  it('returns a null first comment and no warnings when the slot has none', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.firstComment).toBeNull();
    expect(detail?.slot.commentWarnings).toEqual([]);
  });

  it('returns postUrl built from the public app URL', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://post-engineer.com');
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.postUrl).toBe('https://post-engineer.com/posts/slot-1');
  });

  it('returns a null postUrl when the public app URL is not configured', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    vi.stubEnv('NEXT_PUBLIC_APP_URL', undefined);
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.slot.postUrl).toBeNull();
  });

  it('scopes the slot lookup by user_id, so another user’s slot never matches', async () => {
    const { supabase, chains } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(chains['scheduled_posts'].eq).toHaveBeenCalledWith('id', 'slot-1');
    expect(chains['scheduled_posts'].eq).toHaveBeenCalledWith('user_id', 'user-1');
  });

  it('returns the schedule facebook page ids, empty when the column is absent', async () => {
    const tables = {
      scheduled_posts: { data: SLOT_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    };
    const withPages = mockSupabase({ ...tables, schedules: { data: { ...SCHEDULE_ROW, providers: ['facebook'], facebook_account_ids: ['page-1', 'page-2'] }, error: null } });
    const detail = await getSlotPost(withPages.supabase, 'slot-1', 'user-1', null);
    expect(detail?.schedule.facebookAccountIds).toEqual(['page-1', 'page-2']);

    const legacy = mockSupabase({ ...tables, schedules: { data: SCHEDULE_ROW, error: null } });
    const legacyDetail = await getSlotPost(legacy.supabase, 'slot-1', 'user-1', null);
    expect(legacyDetail?.schedule.facebookAccountIds).toEqual([]);
  });

  it('returns the schedule rumble channel ids, empty when the column is absent', async () => {
    const tables = {
      scheduled_posts: { data: SLOT_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    };
    const withChannels = mockSupabase({ ...tables, schedules: { data: { ...SCHEDULE_ROW, providers: ['rumble'], rumble_account_ids: ['chan-1', 'chan-2'] }, error: null } });
    const detail = await getSlotPost(withChannels.supabase, 'slot-1', 'user-1', null);
    expect(detail?.schedule.rumbleAccountIds).toEqual(['chan-1', 'chan-2']);

    const legacy = mockSupabase({ ...tables, schedules: { data: SCHEDULE_ROW, error: null } });
    const legacyDetail = await getSlotPost(legacy.supabase, 'slot-1', 'user-1', null);
    expect(legacyDetail?.schedule.rumbleAccountIds).toEqual([]);
  });

  it('returns the schedule fanvue account ids, empty when the column is absent', async () => {
    const tables = {
      scheduled_posts: { data: SLOT_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    };
    const withAccounts = mockSupabase({ ...tables, schedules: { data: { ...SCHEDULE_ROW, providers: ['fanvue'], fanvue_account_ids: ['fv-1', 'fv-2'] }, error: null } });
    const detail = await getSlotPost(withAccounts.supabase, 'slot-1', 'user-1', null);
    expect(detail?.schedule.fanvueAccountIds).toEqual(['fv-1', 'fv-2']);

    const legacy = mockSupabase({ ...tables, schedules: { data: SCHEDULE_ROW, error: null } });
    const legacyDetail = await getSlotPost(legacy.supabase, 'slot-1', 'user-1', null);
    expect(legacyDetail?.schedule.fanvueAccountIds).toEqual([]);
  });

  it('returns null for an unknown id (PGRST116)', async () => {
    const { supabase } = mockSupabase({});
    await expect(getSlotPost(supabase, 'nope', 'user-1', null)).resolves.toBeNull();
  });

  it('returns null when the schedule row is gone', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: null, error: null },
    });
    await expect(getSlotPost(supabase, 'slot-1', 'user-1', null)).resolves.toBeNull();
  });

  it('throws on DB errors so callers can 500', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: null, error: new Error('db down') },
    });
    await expect(getSlotPost(supabase, 'slot-1', 'user-1', null)).rejects.toThrow('db down');
  });

  it('throws when the schedule lookup hits a DB error', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: null, error: new Error('db down') },
    });
    await expect(getSlotPost(supabase, 'slot-1', 'user-1', null)).rejects.toThrow('db down');
  });

  it('degrades to a null persona when the persona lookup 404s', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: null, error: PGRST116 },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', null);
    expect(detail?.persona).toBeNull();
    expect(detail?.slot.id).toBe('slot-1');
  });

});


describe('persona scope (persona-scoped API keys)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('personaScopeOf is null for a session, OAuth or unscoped key and the list for a scoped key', () => {
    expect(personaScopeOf({ isApiKey: false })).toBeNull();
    expect(personaScopeOf({ isApiKey: true, personaIds: null })).toBeNull();
    expect(personaScopeOf({ isApiKey: true, personaIds: ['persona-1'] })).toEqual(['persona-1']);
    expect(personaScopeOf({ isApiKey: true, personaIds: [] })).toEqual([]);
  });

  it('returns an in-scope slot', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', ['persona-1']);
    expect(detail?.slot.id).toBe('slot-1');
  });

  it('returns null for a slot of another persona', async () => {
    const { supabase, from } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
    });
    await expect(getSlotPost(supabase, 'slot-1', 'user-1', ['persona-2'])).resolves.toBeNull();
    expect(from).toHaveBeenCalledWith('schedules');
    expect(from).not.toHaveBeenCalledWith('personas');
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('returns a persona-less slot to a scoped key', async () => {
    const { supabase } = mockSupabase({
      scheduled_posts: { data: SLOT_ROW, error: null },
      schedules: { data: { ...SCHEDULE_ROW, persona_id: null }, error: null },
    });
    const detail = await getSlotPost(supabase, 'slot-1', 'user-1', []);
    expect(detail?.slot.id).toBe('slot-1');
    expect(detail?.persona).toBeNull();
  });

});

describe('getSlotPost prompt facts', () => {
  const VERSION_ID = '7b0e6c1e-0000-4000-8000-000000000001';
  const SLOT_WITH_PROMPT = { ...SLOT_ROW, prompt_version_id: VERSION_ID };
  const PERMISSION_DENIED = { code: '42501', message: 'permission denied for table prompt_versions' };
  const PUBLIC_PROMPT_OF_ANOTHER_USER = {
    slug: 'community-hook',
    title: 'Community hook',
    version: 2,
    source: 'user',
    owner_id: 'other-user',
  };

  function sessionTables(overrides: Record<string, { data: unknown; error: unknown }> = {}) {
    return {
      scheduled_posts: { data: SLOT_WITH_PROMPT, error: null },
      schedules: { data: SCHEDULE_ROW, error: null },
      personas: { data: { id: 'persona-1', name: 'Viva Leve' }, error: null },
      prompt_versions: { data: null, error: PERMISSION_DENIED },
      ...overrides,
    };
  }

  function useServiceClient(outcome: { data: unknown; error: unknown }) {
    const service = mockSupabase({ prompt_versions: outcome });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(service.supabase);
    return service;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the prompt version with the service client for a cookie-session caller, even when another user owns the public prompt', async () => {
    const session = mockSupabase(sessionTables());
    const service = useServiceClient({ data: PUBLIC_PROMPT_OF_ANOTHER_USER, error: null });
    const detail = await getSlotPost(session.supabase, 'slot-1', 'user-1', null);
    expect(detail?.prompt).toEqual({ slug: 'community-hook', title: 'Community hook', version: 2, hash: null, source: 'user' });
    expect(session.from).not.toHaveBeenCalledWith('prompt_versions');
    expect(service.from).toHaveBeenCalledWith('prompt_versions');
    expect(service.chains['prompt_versions'].eq.mock.calls).toEqual([['id', VERSION_ID]]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does not touch the service client when the slot is not the caller\'s', async () => {
    const session = mockSupabase(sessionTables({ scheduled_posts: { data: null, error: PGRST116 } }));
    await expect(getSlotPost(session.supabase, 'slot-1', 'user-1', null)).resolves.toBeNull();
    expect(session.chains['scheduled_posts'].eq.mock.calls).toContainEqual(['user_id', 'user-1']);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('does not touch the service client when the schedule is outside the API-key persona scope', async () => {
    const session = mockSupabase(sessionTables());
    await expect(getSlotPost(session.supabase, 'slot-1', 'user-1', ['persona-2'])).resolves.toBeNull();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('resolves an official promptRef locally without reading prompt_versions', async () => {
    const ref = `official:post-engineer-publish@sha256:${'a'.repeat(64)}`;
    const session = mockSupabase(sessionTables({ scheduled_posts: { data: { ...SLOT_ROW, prompt_ref: ref, prompt_version_id: null }, error: null } }));
    const detail = await getSlotPost(session.supabase, 'slot-1', 'user-1', null);
    expect(detail?.prompt).toEqual({ slug: 'post-engineer-publish', title: 'post-engineer-publish', version: null, hash: 'a'.repeat(64), source: 'official' });
    expect(session.from).not.toHaveBeenCalledWith('prompt_versions');
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('resolves a local promptRef locally as a user source', async () => {
    const ref = `local:my-skill@sha256:${'b'.repeat(64)}`;
    const session = mockSupabase(sessionTables({ scheduled_posts: { data: { ...SLOT_ROW, prompt_ref: ref, prompt_version_id: null }, error: null } }));
    const detail = await getSlotPost(session.supabase, 'slot-1', 'user-1', null);
    expect(detail?.prompt).toEqual({ slug: 'my-skill', title: 'my-skill', version: null, hash: 'b'.repeat(64), source: 'user' });
    expect(session.from).not.toHaveBeenCalledWith('prompt_versions');
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('does not create the service client for a slot with no prompt version', async () => {
    const session = mockSupabase(sessionTables({ scheduled_posts: { data: { ...SLOT_ROW, prompt_version_id: null }, error: null } }));
    const detail = await getSlotPost(session.supabase, 'slot-1', 'user-1', null);
    expect(detail?.prompt).toBeNull();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('does not touch the service client when the schedule is not the caller\'s', async () => {
    const session = mockSupabase(sessionTables({ schedules: { data: null, error: null } }));
    await expect(getSlotPost(session.supabase, 'slot-1', 'user-1', null)).resolves.toBeNull();
    expect(session.chains['schedules'].eq.mock.calls).toContainEqual(['user_id', 'user-1']);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('logs at error level and hides the prompt when the service read fails', async () => {
    const session = mockSupabase(sessionTables());
    useServiceClient({ data: null, error: { code: 'XX000', message: 'down' } });
    const detail = await getSlotPost(session.supabase, 'slot-1', 'user-1', null);
    expect(detail?.prompt).toBeNull();
    expect(detail?.slot.id).toBe('slot-1');
    expect(logger.error).toHaveBeenCalledWith(
      '[prompt-versions] post prompt lookup failed',
      { code: 'XX000', message: 'down' },
      { versionId: VERSION_ID, code: 'XX000' },
    );
  });
});
