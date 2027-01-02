import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => {
    return handler(args);
  },
}));
import { handleCreatePersona, handleUpdatePersona, handleListSocialAccounts, handleListSchedules, handleCancelSchedule, handleConnectAccount, ListPostsSchema, CreatePersonaSchema, UpdatePersonaSchema } from '../tools.js';
import type { ResponseOf } from '../contracts/endpoint.js';
import { cancelToken } from '../schedule-cancel.js';

const CANCEL_PREVIEW: ResponseOf<typeof import('../contracts/schedule.js').getCancelSchedulePreview> = {
  success: true,
  schedule: { id: 'sched-1', persona: { id: 'per-1', name: 'Maya' }, providers: ['youtube'], publishMode: 'scheduled' },
  counts: { cancellable: 1, publishing: 0, published: 1, failed: 0, expired: 0, total: 2 },
  posts: [{ id: 'post-1', publishAt: '2026-12-11T10:00:00.000Z', status: 'ready', title: 'Launch day' }],
  postsTotal: 1,
};
const CANCEL_TOKEN = cancelToken('sched-1', CANCEL_PREVIEW);
import { cancelSchedule as cancelScheduleContract, getSlot as getSlotContract, listPosts as listPostsContract, listSchedules as listSchedulesContract } from '../contracts/schedule.js';

import { handleListPosts } from '../tools-posts.js';
import { listPostsInRange } from '../client-posts.js';
import { handleGetPersonaPublishingAccounts, handleSetPersonaPublishingAccounts } from '../tools-publishing-accounts.js';
import type { PostEngineerClient } from '../client.js';
import type { McpToolResponse } from '../tools.js';

function textOf(response: McpToolResponse): string {
  const block = response.content[0];
  if (!block || block.type !== 'text') throw new Error('expected a text content block');
  return block.text;
}

const FULL_SCHEDULE_ROW: ResponseOf<typeof listSchedulesContract>['schedules'][number] = {
  id: 'sched-1',
  persona_id: 'persona-123',
  providers: ['youtube'],
  youtube_account_ids: ['yt-1'],
  instagram_account_ids: [],
  linkedin_account_ids: [],
  bluesky_account_ids: [],
  threads_account_ids: [],
  facebook_account_ids: [],
  pinterest_account_ids: [],
  pinterest_board_id: null,
  threespeak_account_ids: [],
  fanvue_account_ids: [],
  telegram_account_ids: [],
  tumblr_account_ids: [], ghost_account_ids: [],
  wordpress_account_ids: [],
  blogger_account_ids: [],
  mastodon_account_ids: [],
  devto_account_ids: [],
  hashnode_account_ids: [],
  days_of_week: [1, 3, 5],
  start_hour: 9,
  end_hour: 17,
  posts_per_day: 2,
  timezone: 'Europe/Lisbon',
  active: true,
  created_at: '2026-10-01T00:00:00Z',
  publish_mode: 'scheduled',
};

const FULL_STATUS_SLOT: ResponseOf<typeof listPostsContract>['upcoming'][number] = {
  id: 'up-1',
  slot_at: '2026-09-24T10:00:00Z',
  status: 'ready',
  title: 'Next',
  error: null,
  published_at: null,
  schedule_id: 's1',
  postUrl: null,
};

const FULL_CANCEL_RESULT: ResponseOf<typeof cancelScheduleContract> = {
  success: true,
  cancelledSlotIds: ['slot-1'],
};

const FULL_SLOT_DETAIL: ResponseOf<typeof getSlotContract> = {
  success: true,
  slot: {
    id: 'slot-1',
    scheduleId: 'sched-1',
    slotAt: '2026-10-10T20:00:00Z',
    status: 'ready',
    title: 'Launch day',
    description: null,
    error: null,
    publishedAt: null,
    retry: null,
    postUrl: 'https://post-engineer.com/posts/slot-1',
    publishLinks: [],
    userNotices: [],
    firstComment: null,
    commentWarnings: [],
    providerFailures: [],
  },
  schedule: {
    id: 'sched-1',
    personaId: 'persona-1',
    providers: ['youtube'],
    youtubeAccountIds: ['yt-1'],
    instagramAccountIds: [],
    linkedinAccountIds: [],
    blueskyAccountIds: [],
    threadsAccountIds: [],
    facebookAccountIds: [],
    pinterestAccountIds: [],
    pinterestBoardId: null,
    threespeakAccountIds: [],
    fanvueAccountIds: [],
    telegramAccountIds: [],
    tumblrAccountIds: [], ghostAccountIds: [],
    wordpressAccountIds: [],
    bloggerAccountIds: [],
    mastodonAccountIds: [],
    devtoAccountIds: [],
    hashnodeAccountIds: [],
    timezone: 'Europe/Lisbon',
    publishMode: 'scheduled',
  },
  persona: { id: 'persona-1', name: 'Ava' },
  prompt: null,
  script: null,
  metrics: [],
};

describe('MCP Tool Handlers', () => {
  const mockClient = {
    createPersona: vi.fn(),
    listPersonas: vi.fn(),
    listVoices: vi.fn(),
    listFaces: vi.fn(),
    updatePersona: vi.fn(),
    listSocialAccounts: vi.fn(),
    listSchedules: vi.fn(),
    listPosts: vi.fn(),

    cancelSchedule: vi.fn(),
    getCancelSchedulePreview: vi.fn(),
    getTokenBalance: vi.fn(),
    getVideoStatus: vi.fn(),
    getOAuthConnectUrl: vi.fn(),
    request: vi.fn(),
    getHeaders: vi.fn().mockReturnValue({}),
  } as unknown as PostEngineerClient;


  it('handleUpdatePersona returns error when the API fails', async () => {
    vi.mocked(mockClient.updatePersona).mockRejectedValue(new Error('Failed to update persona: 404 Persona not found.'));

    const response = await handleUpdatePersona(mockClient, { personaId: 'missing' });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Persona not found');
  });

  it('handleListSocialAccounts returns connected accounts', async () => {
    vi.mocked(mockClient.listSocialAccounts).mockResolvedValue({
      authenticated: true,
      refreshPending: false,
      accounts: [{ provider: 'youtube', recordId: 'rec-1', channelId: 'chan-1', channelName: 'Chan', connectedAt: 1700000000000, lastUsed: 1700000000000 }],
      message: 'Accounts retrieved from Supabase',
    });

    const response = await handleListSocialAccounts(mockClient);

    expect(mockClient.listSocialAccounts).toHaveBeenCalledOnce();
    expect(textOf(response)).toContain('chan-1');
  });

  it('handleListSocialAccounts refreshes before answering while the profile sync is pending', async () => {
    const listSocialAccounts = vi.mocked(mockClient.listSocialAccounts);
    listSocialAccounts.mockReset();
    listSocialAccounts
      .mockResolvedValueOnce({
        authenticated: true,
        refreshPending: true,
        accounts: [{ provider: 'youtube', recordId: 'rec-1', channelId: 'chan-1', channelName: 'Stale Chan', connectedAt: 1700000000000, lastUsed: 1700000000000 }],
        message: 'Accounts retrieved from Supabase',
      })
      .mockResolvedValueOnce({
        authenticated: true,
        refreshPending: false,
        accounts: [{ provider: 'youtube', recordId: 'rec-1', channelId: 'chan-1', channelName: 'Fresh Chan', connectedAt: 1700000000000, lastUsed: 1700000000000 }],
        message: 'Accounts retrieved from Supabase',
      });

    const response = await handleListSocialAccounts(mockClient);

    expect(listSocialAccounts).toHaveBeenCalledTimes(2);
    expect(listSocialAccounts).toHaveBeenNthCalledWith(2, { refresh: true });
    expect(textOf(response)).toContain('Fresh Chan');
    expect(textOf(response)).not.toContain('Stale Chan');
  });

  it('handleListSocialAccounts keeps the stored listing when the refresh fails', async () => {
    const listSocialAccounts = vi.mocked(mockClient.listSocialAccounts);
    listSocialAccounts.mockReset();
    listSocialAccounts
      .mockResolvedValueOnce({
        authenticated: true,
        refreshPending: true,
        accounts: [{ provider: 'youtube', recordId: 'rec-1', channelId: 'chan-1', channelName: 'Stale Chan', connectedAt: 1700000000000, lastUsed: 1700000000000 }],
        message: 'Accounts retrieved from Supabase',
      })
      .mockRejectedValueOnce(new Error('Failed to list social accounts: 429 Too Many Requests.'));

    const response = await handleListSocialAccounts(mockClient);

    expect(listSocialAccounts).toHaveBeenCalledTimes(2);
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('Stale Chan');
    expect(textOf(response)).not.toContain('Too Many Requests');
  });

  it('handleGetPersonaPublishingAccounts returns the persona defaults', async () => {
    vi.mocked(mockClient.request).mockResolvedValue({
      success: true,
      defaults: { youtube: [], instagram: [], bluesky: ['did:plc:a'], linkedin: [], threads: [], facebook: [], pinterest: [], '3speak': [], fanvue: [], telegram: [], tumblr: [], ghost: [], wordpress: [], blogger: [], mastodon: [], devto: [], hashnode: [] },
    });

    const response = await handleGetPersonaPublishingAccounts(mockClient, { personaId: 'p-1' });

    expect(mockClient.request).toHaveBeenCalledWith(
      '/api/persona/publishing-accounts?personaId=p-1',
      { method: 'GET', headers: {} },
      'get persona publishing accounts',
    );
    expect(textOf(response)).toContain('did:plc:a');
  });

  it('handleSetPersonaPublishingAccounts replaces the defaults', async () => {
    vi.mocked(mockClient.request).mockResolvedValue({
      success: true,
      defaults: { youtube: ['UC-1'], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [], pinterest: [], '3speak': [], fanvue: [], telegram: [], tumblr: [], ghost: [], wordpress: [], blogger: [], mastodon: [], devto: [], hashnode: [] },
    });

    const response = await handleSetPersonaPublishingAccounts(mockClient, {
      personaId: 'p-1',
      accounts: { youtube: ['UC-1'], bluesky: [] },
    });

    expect(mockClient.request).toHaveBeenCalledWith(
      '/api/persona/publishing-accounts?personaId=p-1',
      {
        method: 'PUT',
        headers: {},
        body: JSON.stringify({ accounts: { youtube: ['UC-1'], bluesky: [] } }),
      },
      'set persona publishing accounts',
    );
    expect(textOf(response)).toContain('updated successfully');
  });

  it('handleListSchedules returns schedules', async () => {
    vi.mocked(mockClient.listSchedules).mockResolvedValue({
      success: true,
      schedules: [FULL_SCHEDULE_ROW],
    });

    const response = await handleListSchedules(mockClient);

    expect(mockClient.listSchedules).toHaveBeenCalledOnce();
    expect(textOf(response)).toContain('sched-1');
  });

  it('ListPostsSchema defaults limit to 20 and caps it at 500', () => {
    expect(ListPostsSchema.parse({}).limit).toBe(20);
    expect(ListPostsSchema.parse({ limit: 500 }).limit).toBe(500);
    expect(() => ListPostsSchema.parse({ limit: 0 })).toThrow();
    expect(() => ListPostsSchema.parse({ limit: 501 })).toThrow();
    expect(() => ListPostsSchema.parse({ limit: 1.5 })).toThrow();
  });

  it('handleListPosts returns an error result when the client fails', async () => {
    vi.mocked(mockClient.listPosts).mockRejectedValue(new Error('boom'));

    const response = await handleListPosts(mockClient, { limit: 20 });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Error in posts · list: boom');
  });

  it('ListPostsSchema requires from and to together and validates the timestamps', () => {
    const FROM = '2026-11-01T00:00:00-03:00';
    const TO = '2026-12-01T00:00:00-03:00';
    expect(ListPostsSchema.parse({ from: FROM, to: TO })).toMatchObject({ from: FROM, to: TO });
    expect(() => ListPostsSchema.parse({ from: FROM })).toThrow();
    expect(() => ListPostsSchema.parse({ to: TO })).toThrow();
    expect(() => ListPostsSchema.parse({ from: '2026-11-01', to: '2026-12-01' })).toThrow();
  });

  it('handleListPosts in range mode calls the range endpoint and never sends limit', async () => {
    vi.mocked(mockClient.listPosts).mockClear();
    vi.mocked(mockClient.request).mockClear();
    vi.mocked(mockClient.request).mockResolvedValue({
      success: true,
      slots: [{ ...FULL_STATUS_SLOT, id: 's-1' }],
      truncated: false,
    });

    const response = await handleListPosts(mockClient, {
      limit: 20,
      from: '2026-11-01T00:00:00-03:00',
      to: '2026-12-01T00:00:00-03:00',
    });

    expect(mockClient.listPosts).not.toHaveBeenCalled();
    const [path] = vi.mocked(mockClient.request).mock.calls[0];
    expect(path).toBe('/api/schedule/status?from=2026-11-01T00%3A00%3A00-03%3A00&to=2026-12-01T00%3A00%3A00-03%3A00');
    expect(path).not.toContain('limit');
    expect(textOf(response)).toContain('s-1');
  });

  it('handleListPosts rejects a lone from without calling the API', async () => {
    vi.mocked(mockClient.listPosts).mockClear();
    vi.mocked(mockClient.request).mockClear();
    const response = await handleListPosts(mockClient, { limit: 20, from: '2026-11-01T00:00:00Z' });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('from and to must be provided together');
    expect(mockClient.listPosts).not.toHaveBeenCalled();
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  it('listPostsInRange labels failures as list posts', async () => {
    vi.mocked(mockClient.request).mockRejectedValue(new Error('Failed to list posts: 400 Bad Request'));
    await expect(listPostsInRange(mockClient, { from: 'a', to: 'b' })).rejects.toThrow('Failed to list posts: 400');
  });

  it('handleCancelSchedule carries the refusal of a network that still holds an item', async () => {
    vi.mocked(mockClient.getCancelSchedulePreview).mockResolvedValue(CANCEL_PREVIEW);
    vi.mocked(mockClient.cancelSchedule).mockRejectedValue(
      new Error(
        'YouTube will not let this app remove the scheduled post. Open it on YouTube to remove it there. ' +
          'https://www.youtube.com/watch?v=vid-1',
      ),
    );

    const response = await handleCancelSchedule(mockClient, { scheduleId: 'sched-1', confirmToken: CANCEL_TOKEN });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Open it on YouTube to remove it there.');
    expect(textOf(response)).toContain('https://www.youtube.com/watch?v=vid-1');
  });

  it('handleCancelSchedule cancels by id', async () => {
    vi.mocked(mockClient.getCancelSchedulePreview).mockResolvedValue(CANCEL_PREVIEW);
    vi.mocked(mockClient.cancelSchedule).mockResolvedValue(FULL_CANCEL_RESULT);

    const response = await handleCancelSchedule(mockClient, { scheduleId: 'sched-1', confirmToken: CANCEL_TOKEN });

    expect(mockClient.cancelSchedule).toHaveBeenCalledWith('sched-1');
    expect(textOf(response)).toContain('Schedule cancelled');
  });


  it('handleConnectAccount returns the OAuth authorization URL with instructions', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockResolvedValue({
      success: true,
      auth_url: 'https://www.instagram.com/oauth/authorize?state=abc',
    });

    const response = await handleConnectAccount(mockClient, { provider: 'instagram' });

    expect(mockClient.getOAuthConnectUrl).toHaveBeenCalledWith('instagram');
    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('https://www.instagram.com/oauth/authorize?state=abc');
    expect(text).toMatch(/open/i);
    expect(text).toMatch(/authorize/i);
    expect(text).toMatch(/signed in to Post Engineer/i);
    expect(text).toContain('accounts (action: list)');
    expect(text).not.toContain('connected automatically');
    expect(text).toMatch(/confirm/i);
  });

  it('handleConnectAccount returns the OAuth authorization URL for fanvue', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockResolvedValue({
      success: true,
      auth_url: 'https://www.fanvue.com/oauth/authorize?state=abc',
    });

    const response = await handleConnectAccount(mockClient, { provider: 'fanvue' });

    expect(mockClient.getOAuthConnectUrl).toHaveBeenCalledWith('fanvue');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('https://www.fanvue.com/oauth/authorize?state=abc');
  });

  it('handleConnectAccount explains the explicit Blogger blog picker', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockResolvedValue({
      success: true,
      auth_url: 'https://accounts.google.com/o/oauth2/v2/auth?state=abc',
    });

    const response = await handleConnectAccount(mockClient, { provider: 'blogger' });

    expect(mockClient.getOAuthConnectUrl).toHaveBeenCalledWith('blogger');
    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('https://accounts.google.com/o/oauth2/v2/auth?state=abc');
    expect(text).toContain('pick the blog to connect in the popup');
    expect(text).toContain('never guesses a blog');
    expect(text).not.toContain('connected automatically');
  });

  it('ConnectAccountSchema accepts fanvue as an OAuth provider', async () => {
    const { ConnectAccountSchema } = await import('../tools.js');
    expect(ConnectAccountSchema.safeParse({ provider: 'fanvue' }).success).toBe(true);
    expect(ConnectAccountSchema.safeParse({ provider: 'myspace' }).success).toBe(false);
  });

  it('ConnectAccountSchema accepts every network, pinterest included', async () => {
    const { ConnectAccountSchema } = await import('../tools.js');
    const { SOCIAL_PROVIDERS } = await import('../contracts/providers.js');
    for (const provider of SOCIAL_PROVIDERS) {
      expect(ConnectAccountSchema.safeParse({ provider }).success, provider).toBe(true);
    }
    expect(ConnectAccountSchema.safeParse({ provider: 'pinterest' }).success).toBe(true);
  });

  it('handleConnectAccount returns the OAuth authorization URL for pinterest', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockResolvedValue({
      success: true,
      auth_url: 'https://www.pinterest.com/oauth/?state=abc',
    });

    const response = await handleConnectAccount(mockClient, { provider: 'pinterest' });

    expect(mockClient.getOAuthConnectUrl).toHaveBeenCalledWith('pinterest');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('https://www.pinterest.com/oauth/?state=abc');
  });

  it('handleConnectAccount rejects non-https auth_url schemes', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockResolvedValue({
      success: true,
      auth_url: 'javascript:alert(1)',
    });

    const response = await handleConnectAccount(mockClient, { provider: 'instagram' });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toMatch(/^Error in accounts_write · connect: .*non-https auth_url/);
    expect(textOf(response)).not.toContain('javascript:');
  });

  it('handleConnectAccount returns an error when the connect-url request fails', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockRejectedValue(
      new Error('Failed to get OAuth connect URL: 401 Authentication required.')
    );

    const response = await handleConnectAccount(mockClient, { provider: 'youtube' });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toMatch(/Failed to get OAuth connect URL/);
  });

  it.each(['bluesky', '3speak', 'telegram'] as const)(
    'handleConnectAccount sends %s to the accounts page instead of taking a credential',
    async (provider) => {
      const response = await handleConnectAccount(mockClient, { provider });

      expect(response.isError).toBeUndefined();
      const text = textOf(response);
      expect(text).toContain('https://post-engineer.com/accounts');
      expect(text).toMatch(/never passes through this conversation/);
    },
  );

  it('handleConnectAccount requires both the Hashnode token and a Pro publication choice', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockClear();
    const response = await handleConnectAccount(mockClient, { provider: 'hashnode' });

    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('https://post-engineer.com/accounts');
    expect(text).toContain('Personal Access Token and a publication choice are both required');
    expect(text).toContain('active Hashnode Pro');
    expect(text).toContain('paste the token there, then pick a publication');
    expect(text).toContain('without a publication the account is not connected and cannot publish');
    expect(text).toMatch(/never passes through this conversation/);
    expect(mockClient.getOAuthConnectUrl).not.toHaveBeenCalled();
  });

  it('ConnectAccountSchema keeps only the provider and drops any credential a client sends', async () => {
    const { ConnectAccountSchema } = await import('../tools.js');
    const parsed = ConnectAccountSchema.parse({
      provider: 'telegram',
      botToken: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      chatId: '-1001234567890',
      chatType: 'channel',
    });
    expect(parsed).toEqual({ provider: 'telegram' });
  });

  it('handleConnectAccount sends Mastodon to the accounts page instead of taking an instance or credential', async () => {
    vi.mocked(mockClient.getOAuthConnectUrl).mockClear();
    const response = await handleConnectAccount(mockClient, { provider: 'mastodon' });

    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('https://post-engineer.com/accounts');
    expect(text).toContain('mastodon.social');
    expect(text).toMatch(/instance host/i);
    expect(text).toMatch(/browser OAuth/i);
    expect(text).toContain('accounts (action: list)');
    expect(mockClient.getOAuthConnectUrl).not.toHaveBeenCalled();
  });

  it('ConnectAccountSchema keeps only the provider for Mastodon and drops instance or secret fields', async () => {
    const { ConnectAccountSchema } = await import('../tools.js');
    const parsed = ConnectAccountSchema.parse({
      provider: 'mastodon',
      instance: 'evil.example',
      client_id: 'client',
      client_secret: 'secret',
      access_token: 'token',
    });
    expect(parsed).toEqual({ provider: 'mastodon' });
  });
});


describe('schema bounds', () => {
  it('CreatePersonaSchema accepts a persona without a photo', () => {
    expect(CreatePersonaSchema.safeParse({ accounts: { youtube: ['acct-1'] }, name: 'x' }).success).toBe(true);
  });

  it('CreatePersonaSchema rejects an empty name and an empty avatarPath', () => {
    expect(CreatePersonaSchema.safeParse({ accounts: { youtube: ['acct-1'] }, name: '' }).success).toBe(false);
    expect(CreatePersonaSchema.safeParse({ accounts: { youtube: ['acct-1'] }, name: 'x', avatarPath: '' }).success).toBe(false);
  });

  it('UpdatePersonaSchema requires a personaId and accepts a name alone', () => {
    expect(UpdatePersonaSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(UpdatePersonaSchema.safeParse({ personaId: 'p1', name: 'x' }).success).toBe(true);
  });

  it('persona schemas drop the removed generation fields instead of forwarding them', () => {
    const created = CreatePersonaSchema.parse({
      accounts: { youtube: ['acct-1'] },
      name: 'x',
      voiceId: 'chatterbox:kokoro_am_michael',
      language: 'pt-BR',
      faceQuality: 'ok',
    });
    expect(Object.keys(created).sort()).toEqual(['accounts', 'name']);
    const updated = UpdatePersonaSchema.parse({ personaId: 'p1', faceQuality: 'ultra' });
    expect(Object.keys(updated)).toEqual(['personaId']);
  });

  it('handleConnectAccount errors clearly when the response has no auth_url', async () => {
    const client = { getOAuthConnectUrl: vi.fn() } as unknown as PostEngineerClient;
    vi.mocked(client.getOAuthConnectUrl).mockResolvedValue({ success: true } as never);

    const response = await handleConnectAccount(client, { provider: 'youtube' });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toMatch(/^Error in accounts_write · connect: .*did not return an auth_url/);
  });
});

describe('persona account binding', () => {
  it('CreatePersonaSchema rejects a persona with no bound account (issue #572)', () => {
    const base = { name: 'X' };
    const missing = CreatePersonaSchema.safeParse(base);
    expect(missing.success).toBe(false);
    expect(JSON.stringify(missing.error?.issues)).toContain('"accounts"');
    for (const accounts of [{}, { youtube: [] }]) {
      const parsed = CreatePersonaSchema.safeParse({ ...base, accounts });
      expect(parsed.success).toBe(false);
      expect(JSON.stringify(parsed.error?.issues)).toContain(
        'Select at least one publishing account for this persona',
      );
    }
    expect(
      CreatePersonaSchema.safeParse({ ...base, accounts: { youtube: ['acct-1'] } }).success,
    ).toBe(true);
  });
});

describe('handleLibraryCall message contracts', () => {
  const mockClient = {
    createPersona: vi.fn(),
    cancelSchedule: vi.fn(),
    getCancelSchedulePreview: vi.fn(),
  } as unknown as PostEngineerClient;

  beforeEach(() => {
    vi.mocked(mockClient.createPersona).mockReset();
    vi.mocked(mockClient.cancelSchedule).mockReset();
  });

  it('handleCreatePersona prefixes failures with "Error in personas_write · create:"', async () => {
    vi.mocked(mockClient.createPersona).mockRejectedValue(new Error('boom'));
    const response = await handleCreatePersona(
      mockClient,
      CreatePersonaSchema.parse({
        accounts: { youtube: ['acct-1'] },
        name: 'Alex AI',
      })
    );
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Error in personas_write · create: boom');
  });

  it('handleCancelSchedule prefixes failures with "Error in schedules_write · cancel:"', async () => {
    vi.mocked(mockClient.getCancelSchedulePreview).mockResolvedValue({ ...CANCEL_PREVIEW, schedule: { ...CANCEL_PREVIEW.schedule, id: 's-1' } });
    vi.mocked(mockClient.cancelSchedule).mockRejectedValue(new Error('gone'));
    const response = await handleCancelSchedule(mockClient, { scheduleId: 's-1', confirmToken: cancelToken('s-1', { ...CANCEL_PREVIEW, schedule: { ...CANCEL_PREVIEW.schedule, id: 's-1' } }) });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Error in schedules_write · cancel: gone');
  });

});

describe('slot tools', () => {
  const mockClient = {
    getSlot: vi.fn(),
    updateSlotTitle: vi.fn(),
    deleteSlot: vi.fn(),
    retrySlot: vi.fn(),
    retrySlotDispatch: vi.fn(),
    replaceSlotMedia: vi.fn(),
    resyncNativeSlot: vi.fn(),
  } as unknown as PostEngineerClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GetSlotSchema requires a non-empty postId', async () => {
    const { GetSlotSchema } = await import('../tools.js');
    expect(GetSlotSchema.safeParse({ postId: 'slot-1' }).success).toBe(true);
    expect(GetSlotSchema.safeParse({ postId: '' }).success).toBe(false);
    expect(GetSlotSchema.safeParse({}).success).toBe(false);
  });

  it('UpdateSlotTitleSchema requires postId and a non-empty title', async () => {
    const { UpdateSlotTitleSchema } = await import('../tools.js');
    expect(
      UpdateSlotTitleSchema.safeParse({ postId: 'slot-1', title: 'New' }).success
    ).toBe(true);
    expect(
      UpdateSlotTitleSchema.safeParse({ postId: 'slot-1', title: '' }).success
    ).toBe(false);
    expect(UpdateSlotTitleSchema.safeParse({ postId: 'slot-1' }).success).toBe(false);
  });

  it('handleGetSlot narrows the detail envelope and summarizes', async () => {
    const { handleGetSlot } = await import('../tools.js');
    vi.mocked(mockClient.getSlot).mockResolvedValue({
      ...FULL_SLOT_DETAIL,
      extraUnpinnedField: 'rides through unparsed',
    } as never);

    const response = await handleGetSlot(mockClient, { postId: 'slot-1' });
    expect(mockClient.getSlot).toHaveBeenCalledWith('slot-1');
    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('slot-1');
    expect(text).toContain('Launch day');
    expect(text).toContain('ready');
    expect(text).toContain('"title":"Launch day"');
    expect(text).toContain('"postUrl":"https://post-engineer.com/posts/slot-1"');
    expect(text).not.toContain('extraUnpinnedField');
    expect(text).toContain('"userNotices":[]');
  });

  it('handleGetSlot relays a user notice and tells the agent not to retry', async () => {
    const { handleGetSlot } = await import('../tools.js');
    const notice = 'Bluesky did not publish because the email on this account is not verified. This is a problem with your account. Only you can fix it: verify the email.';
    vi.mocked(mockClient.getSlot).mockResolvedValue({
      ...FULL_SLOT_DETAIL,
      slot: {
        ...FULL_SLOT_DETAIL.slot,
        status: 'publishing',
        userNotices: [{ provider: 'bluesky', accountId: 'b1', code: 'email_not_verified', requiresUser: true, notice }],
        providerFailures: [{ provider: 'bluesky', accountId: 'b1', code: 'email_not_verified', status: 'failed', requiresUser: false, notice }],
      },
    });

    const text = textOf(await handleGetSlot(mockClient, { postId: 'slot-1' }));
    expect(text).toContain(notice);
    expect(text).toContain('Do not retry');
    expect(text).toContain('Only the user can fix this account');
  });

  it('handleGetSlot names an untitled slot when the title is missing', async () => {
    const { handleGetSlot } = await import('../tools.js');
    vi.mocked(mockClient.getSlot).mockResolvedValue({
      ...FULL_SLOT_DETAIL,
      slot: { ...FULL_SLOT_DETAIL.slot, title: null },
    });

    const text = textOf(await handleGetSlot(mockClient, { postId: 'slot-1' }));
    expect(text).toContain('(untitled)');
  });

  it('handleGetSlot quotes a provider failure that is not an account reconnect', async () => {
    const { handleGetSlot } = await import('../tools.js');
    const notice = 'YouTube did not publish because the account hit an upload or rate limit. This usually clears on its own. Automatic retries are finished; schedule the post again later.';
    vi.mocked(mockClient.getSlot).mockResolvedValue({
      ...FULL_SLOT_DETAIL,
      slot: {
        ...FULL_SLOT_DETAIL.slot,
        status: 'failed',
        error: 'publish failed after 3 attempts: all providers failed: youtube: uploadLimitExceeded',
        userNotices: [],
        providerFailures: [{ provider: 'youtube', accountId: 'c1', code: 'upload_limit', status: 'failed', requiresUser: false, notice }],
      },
    });

    const text = textOf(await handleGetSlot(mockClient, { postId: 'slot-1' }));
    expect(text).toContain(notice);
    expect(text).toContain('"code":"upload_limit"');
    expect(text).toContain('uploadLimitExceeded');
    expect(text).not.toContain('Do not retry');
  });

  it('handleGetSlot surfaces API errors with the structured contract', async () => {
    const { handleGetSlot } = await import('../tools.js');
    const { ApiError } = await import('../errors.js');
    vi.mocked(mockClient.getSlot).mockRejectedValue(
      new ApiError('Failed to get slot: 404 Slot not found.', 'SLOT_NOT_FOUND', 'postId')
    );

    const response = await handleGetSlot(mockClient, { postId: 'nope' });
    expect(response.isError).toBe(true);
    const text = textOf(response);
    expect(text).toContain('"code":"SLOT_NOT_FOUND"');
    expect(text).toContain('"field":"postId"');
  });

  it('handleUpdateSlotTitle passes the trimmed title and summarizes', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    vi.mocked(mockClient.updateSlotTitle).mockResolvedValue({
      success: true,
      title: 'New title',
    });

    const response = await handleUpdateSlotTitle(mockClient, {
      postId: 'slot-1',
      title: 'New title',
    });
    expect(mockClient.updateSlotTitle).toHaveBeenCalledWith('slot-1', 'New title', undefined);
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('New title');
  });

  it('handleUpdateSlotTitle sets a first comment alone and says so', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    vi.mocked(mockClient.updateSlotTitle).mockResolvedValue({ success: true, title: 'Existing', firstComment: 'Link in bio' });
    const response = await handleUpdateSlotTitle(mockClient, { postId: 'slot-1', firstComment: 'Link in bio' });
    expect(mockClient.updateSlotTitle).toHaveBeenCalledWith('slot-1', undefined, 'Link in bio');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('first comment set to "Link in bio"');
    expect(textOf(response)).not.toContain('title updated');
  });

  it('handleUpdateSlotTitle rejects clearing the first comment with an empty string', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    vi.mocked(mockClient.updateSlotTitle).mockClear();
    const response = await handleUpdateSlotTitle(mockClient, { postId: 'slot-1', firstComment: '' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('firstComment');
    expect(mockClient.updateSlotTitle).not.toHaveBeenCalled();
  });

  it('handleUpdateSlotTitle updates the title and the first comment in one call', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    vi.mocked(mockClient.updateSlotTitle).mockResolvedValue({ success: true, title: 'T', firstComment: 'Hi' });
    const response = await handleUpdateSlotTitle(mockClient, { postId: 'slot-1', title: 'T', firstComment: 'Hi' });
    expect(mockClient.updateSlotTitle).toHaveBeenCalledWith('slot-1', 'T', 'Hi');
    expect(textOf(response)).toContain('title updated to "T", first comment set to "Hi"');
  });

  it('handleUpdateSlotTitle refuses a call with neither field, before any request', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    vi.mocked(mockClient.updateSlotTitle).mockClear();
    const response = await handleUpdateSlotTitle(mockClient, { postId: 'slot-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Provide title, firstComment or both');
    expect(mockClient.updateSlotTitle).not.toHaveBeenCalled();
  });

  it('handleDeleteSlot confirms the deletion', async () => {
    const { handleDeleteSlot } = await import('../tools.js');
    vi.mocked(mockClient.deleteSlot).mockResolvedValue({ success: true });

    const response = await handleDeleteSlot(mockClient, { postId: 'slot-1' });
    expect(mockClient.deleteSlot).toHaveBeenCalledWith('slot-1');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('slot-1');
  });

  it('handleResyncNativeSlot removes and re-uploads the item on the network', async () => {
    const { handleResyncNativeSlot } = await import('../tools.js');
    vi.mocked(mockClient.resyncNativeSlot).mockResolvedValue({ success: true });

    const response = await handleResyncNativeSlot(mockClient, {
      postId: 'slot-1',
      provider: 'youtube',
      accountId: 'acct-yt',
    });

    expect(mockClient.resyncNativeSlot).toHaveBeenCalledWith('slot-1', 'youtube', 'acct-yt');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('the youtube item was removed');
  });

  it('handleResyncNativeSlot carries the reason the network would not remove the item', async () => {
    const { handleResyncNativeSlot } = await import('../tools.js');
    vi.mocked(mockClient.resyncNativeSlot).mockRejectedValue(
      new Error('The scheduled post is still live on YouTube (YouTube timed out), so this post was not deleted.'),
    );

    const response = await handleResyncNativeSlot(mockClient, {
      postId: 'slot-1',
      provider: 'youtube',
      accountId: 'acct-yt',
    });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('still live on YouTube');
  });

  it('handleDeleteSlot carries the refusal of a network that still holds the item', async () => {
    const { handleDeleteSlot } = await import('../tools.js');
    vi.mocked(mockClient.deleteSlot).mockRejectedValue(
      new Error(
        'The scheduled post is still live on YouTube (YouTube timed out), so this post was not deleted. ' +
          'Remove it on YouTube or try again.',
      ),
    );

    const response = await handleDeleteSlot(mockClient, { postId: 'slot-1' });

    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('still live on YouTube');
    expect(textOf(response)).toContain('Remove it on YouTube');
  });

  it('handleRetrySlot queues the failed slot for a retry', async () => {
    const { handleRetrySlot } = await import('../tools.js');
    vi.mocked(mockClient.retrySlot).mockResolvedValue({ success: true, status: 'ready' });

    const response = await handleRetrySlot(mockClient, { postId: 'slot-1' });
    expect(mockClient.retrySlot).toHaveBeenCalledWith('slot-1');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('Post slot-1 queued for a retry');
  });

  it('handleRetrySlot surfaces an expired-media refusal as a tool error', async () => {
    const { handleRetrySlot } = await import('../tools.js');
    vi.mocked(mockClient.retrySlot).mockRejectedValue(new Error('The media of this post expired. Schedule the post again.'));

    const response = await handleRetrySlot(mockClient, { postId: 'slot-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('media of this post expired');
  });

  it('handleRetrySlotDispatch sets the missing wake-up again', async () => {
    const { handleRetrySlotDispatch } = await import('../tools.js');
    vi.mocked(mockClient.retrySlotDispatch).mockResolvedValue({ success: true, scheduled: true });

    const response = await handleRetrySlotDispatch(mockClient, { postId: 'slot-1' });
    expect(mockClient.retrySlotDispatch).toHaveBeenCalledWith('slot-1');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('Post slot-1 is scheduled again');
  });

  it('handleRetrySlotDispatch surfaces a wake-up service failure as a tool error', async () => {
    const { handleRetrySlotDispatch } = await import('../tools.js');
    vi.mocked(mockClient.retrySlotDispatch).mockRejectedValue(new Error('Could not set the wake-up.'));

    const response = await handleRetrySlotDispatch(mockClient, { postId: 'slot-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Could not set the wake-up.');
  });

  it('handleReplaceSlotMedia binds the new upload and queues the slot again', async () => {
    const { handleReplaceSlotMedia } = await import('../tools.js');
    vi.mocked(mockClient.replaceSlotMedia).mockResolvedValue({ success: true, status: 'ready' });

    const response = await handleReplaceSlotMedia(mockClient, { postId: 'slot-1', uploadId: 'upload-1' });
    expect(mockClient.replaceSlotMedia).toHaveBeenCalledWith('slot-1', 'upload-1');
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('Post slot-1 now uses the new upload');
  });

  it('handleReplaceSlotMedia surfaces a consumed upload as a tool error', async () => {
    const { handleReplaceSlotMedia } = await import('../tools.js');
    vi.mocked(mockClient.replaceSlotMedia).mockRejectedValue(new Error('This upload was already used by another post.'));

    const response = await handleReplaceSlotMedia(mockClient, { postId: 'slot-1', uploadId: 'upload-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('already used');
  });

  it('RetrySlotSchema requires a non-empty postId', async () => {
    const { RetrySlotSchema } = await import('../tools.js');
    expect(RetrySlotSchema.safeParse({ postId: 'slot-1' }).success).toBe(true);
    expect(RetrySlotSchema.safeParse({ postId: '' }).success).toBe(false);
  });

  it('RetrySlotDispatchSchema requires a non-empty postId', async () => {
    const { RetrySlotDispatchSchema } = await import('../tools.js');
    expect(RetrySlotDispatchSchema.safeParse({ postId: 'slot-1' }).success).toBe(true);
    expect(RetrySlotDispatchSchema.safeParse({ postId: '' }).success).toBe(false);
    expect(RetrySlotDispatchSchema.safeParse({}).success).toBe(false);
  });

  it('ReplaceSlotMediaSchema requires a postId and an uploadId', async () => {
    const { ReplaceSlotMediaSchema } = await import('../tools.js');
    expect(ReplaceSlotMediaSchema.safeParse({ postId: 'slot-1', uploadId: 'upload-1' }).success).toBe(true);
    expect(ReplaceSlotMediaSchema.safeParse({ postId: 'slot-1' }).success).toBe(false);
    expect(ReplaceSlotMediaSchema.safeParse({ postId: '', uploadId: 'upload-1' }).success).toBe(false);
  });

  it('DeleteSlotSchema requires a non-empty postId', async () => {
    const { DeleteSlotSchema } = await import('../tools.js');
    expect(DeleteSlotSchema.safeParse({ postId: 'slot-1' }).success).toBe(true);
    expect(DeleteSlotSchema.safeParse({ postId: '' }).success).toBe(false);
  });
});

describe('delete persona tools', () => {
  const mockClient = {
    getPersonaDeletePreview: vi.fn(),
    deletePersona: vi.fn(),
  } as unknown as PostEngineerClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handleDeletePersona confirms the destructive deletion', async () => {
    const { handleDeletePersona } = await import('../tools.js');
    vi.mocked(mockClient.deletePersona).mockResolvedValue({ success: true });

    const response = await handleDeletePersona(mockClient, { personaId: 'persona-1' });
    expect(mockClient.deletePersona).toHaveBeenCalledWith('persona-1');
    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('persona-1');
    expect(text).toMatch(/deleted/i);
  });

  it('handleDeletePersona surfaces API errors with the structured contract', async () => {
    const { handleDeletePersona } = await import('../tools.js');
    const { ApiError } = await import('../errors.js');
    vi.mocked(mockClient.deletePersona).mockRejectedValue(
      new ApiError('Failed to delete persona: 404 Persona not found.', 'PERSONA_NOT_FOUND', 'personaId')
    );

    const response = await handleDeletePersona(mockClient, { personaId: 'nope' });
    expect(response.isError).toBe(true);
    const text = textOf(response);
    expect(text).toContain('"code":"PERSONA_NOT_FOUND"');
    expect(text).toContain('"field":"personaId"');
  });
});

describe('disconnect account tool', () => {
  const mockClient = {
    disconnectAccount: vi.fn(),
  } as unknown as PostEngineerClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DisconnectAccountSchema validates provider and account id', async () => {
    const { DisconnectAccountSchema } = await import('../tools.js');
    expect(
      DisconnectAccountSchema.safeParse({ provider: 'bluesky', providerAccountId: 'did:plc:abc' }).success
    ).toBe(true);
    expect(
      DisconnectAccountSchema.safeParse({ provider: 'fanvue', providerAccountId: 'fan-1' }).success
    ).toBe(true);
    expect(
      DisconnectAccountSchema.safeParse({ provider: 'myspace', providerAccountId: 'acc-1' }).success
    ).toBe(false);
    expect(
      DisconnectAccountSchema.safeParse({ provider: 'youtube', providerAccountId: '' }).success
    ).toBe(false);
  });

  it('handleDisconnectAccount confirms the disconnection', async () => {
    const { handleDisconnectAccount } = await import('../tools.js');
    vi.mocked(mockClient.disconnectAccount).mockResolvedValue({ success: true });

    const response = await handleDisconnectAccount(mockClient, {
      provider: 'bluesky',
      providerAccountId: 'did:plc:abc',
    });
    expect(mockClient.disconnectAccount).toHaveBeenCalledWith('bluesky', 'did:plc:abc');
    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('bluesky');
    expect(text).toContain('did:plc:abc');
    expect(text).toMatch(/disconnected/i);
  });

  it('handleDisconnectAccount names the posts that stay scheduled on the network', async () => {
    const { handleDisconnectAccount } = await import('../tools.js');
    vi.mocked(mockClient.disconnectAccount).mockResolvedValue({ success: true, stillScheduled: ['slot-1', 'slot-2'] });

    const response = await handleDisconnectAccount(mockClient, { provider: 'youtube', providerAccountId: 'chan-1' });
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toBe(
      'Account chan-1 (youtube) disconnected. youtube did not cancel these scheduled posts, and they go public unless the user deletes them there: slot-1, slot-2.',
    );
  });

  it('handleDisconnectAccount surfaces API errors with the structured contract', async () => {
    const { handleDisconnectAccount } = await import('../tools.js');
    const { ApiError } = await import('../errors.js');
    vi.mocked(mockClient.disconnectAccount).mockRejectedValue(
      new ApiError('Failed to disconnect account: 500 Failed to disconnect account.', 'DELETE_ERROR', 'provider')
    );

    const response = await handleDisconnectAccount(mockClient, {
      provider: 'youtube',
      providerAccountId: 'chan-1',
    });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('"code":"DELETE_ERROR"');
  });
});

describe('new tool error paths and narrowing fallbacks', () => {
  const mockClient = {
    getSlot: vi.fn(),
    updateSlotTitle: vi.fn(),
    listVideoGenerations: vi.fn(),
    getVideoGeneration: vi.fn(),
    listTokenTransactions: vi.fn(),
    getPersonaDeletePreview: vi.fn(),
    deletePersona: vi.fn(),
    disconnectAccount: vi.fn(),
  } as unknown as PostEngineerClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handleGetSlot surfaces a plain failure without the structured contract', async () => {
    const { handleGetSlot } = await import('../tools.js');
    vi.mocked(mockClient.getSlot).mockRejectedValue(new Error('network down'));

    const response = await handleGetSlot(mockClient, { postId: 'slot-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toBe('Error in schedules · get_slot: network down');
  });

  it('handleGetSlot surfaces a malformed detail as an error instead of falling back to arg values', async () => {
    const { handleGetSlot } = await import('../tools.js');
    const { MalformedContractResponseError } = await import('../contract-response.js');
    vi.mocked(mockClient.getSlot).mockRejectedValue(
      new MalformedContractResponseError('Malformed response from GET /api/schedule/slots/:slotId.'),
    );

    const response = await handleGetSlot(mockClient, { postId: 'slot-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toBe('Error in schedules · get_slot: Malformed response from GET /api/schedule/slots/:slotId.');
  });

  it('handleGetSlot surfaces wrong-typed detail fields as a malformed error instead of coercing them', async () => {
    const { handleGetSlot } = await import('../tools.js');
    const { MalformedContractResponseError } = await import('../contract-response.js');
    vi.mocked(mockClient.getSlot).mockRejectedValue(
      new MalformedContractResponseError(
        'Malformed response from GET /api/schedule/slots/:slotId at slot.progress.',
      ),
    );

    const response = await handleGetSlot(mockClient, { postId: 'slot-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toBe(
      'Error in schedules · get_slot: Malformed response from GET /api/schedule/slots/:slotId at slot.progress.',
    );
  });

  it('handleUpdateSlotTitle surfaces API errors with the structured contract', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    const { ApiError } = await import('../errors.js');
    vi.mocked(mockClient.updateSlotTitle).mockRejectedValue(
      new ApiError('Failed to update slot title: 409 Slot already generating.', 'SLOT_LOCKED', 'postId')
    );

    const response = await handleUpdateSlotTitle(mockClient, { postId: 'slot-1', title: 'New' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('"code":"SLOT_LOCKED"');
  });

  it('handleUpdateSlotTitle surfaces a plain failure without the structured contract', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    vi.mocked(mockClient.updateSlotTitle).mockRejectedValue(new Error('network down'));

    const response = await handleUpdateSlotTitle(mockClient, { postId: 'slot-1', title: 'New' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toBe('Error in schedules_write · update_slot_title: network down');
  });

  it('handleUpdateSlotTitle falls back to the requested title when the response has none', async () => {
    const { handleUpdateSlotTitle } = await import('../tools.js');
    vi.mocked(mockClient.updateSlotTitle).mockResolvedValue({ success: true });

    const response = await handleUpdateSlotTitle(mockClient, { postId: 'slot-1', title: 'New' });
    expect(response.isError).toBeUndefined();
    expect(textOf(response)).toContain('Post slot-1 title updated to "New".');
  });

  it('handleDeletePersona surfaces a plain failure without the structured contract', async () => {
    const { handleDeletePersona } = await import('../tools.js');
    vi.mocked(mockClient.deletePersona).mockRejectedValue(new Error('network down'));

    const response = await handleDeletePersona(mockClient, { personaId: 'persona-1' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toBe('Error in personas_write · delete: network down');
  });

  it('handleDisconnectAccount surfaces a plain failure without the structured contract', async () => {
    const { handleDisconnectAccount } = await import('../tools.js');
    vi.mocked(mockClient.disconnectAccount).mockRejectedValue(new Error('network down'));

    const response = await handleDisconnectAccount(mockClient, {
      provider: 'youtube',
      providerAccountId: 'chan-1',
    });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toBe('Error in accounts_write · disconnect: network down');
  });
});

describe('publish video direct tool', () => {
  const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
  const mockClient = {
    publishVideoDirect: vi.fn(),
  } as unknown as PostEngineerClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('PublishVideoDirectSchema requires accountIds and validates provider', async () => {
    const { PublishVideoDirectSchema } = await import('../tools.js');
    const base = {
      provider: 'youtube',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      videoPath: '/tmp/clip.mp4',
      accountIds: ['chan-1'],
      title: 't',
      description: 'd',
      tags: ['x'],
      privacyStatus: 'unlisted',
    };
    expect(PublishVideoDirectSchema.safeParse(base).success).toBe(true);
    expect(
      PublishVideoDirectSchema.safeParse({ ...base, accountIds: [] }).success
    ).toBe(false);
    expect(
      PublishVideoDirectSchema.safeParse({ ...base, provider: 'tiktok' }).success
    ).toBe(false);
    expect(
      PublishVideoDirectSchema.safeParse({ ...base, privacyStatus: 'friends' }).success
    ).toBe(false);
    const { personaId: _personaId, ...noPersona } = base;
    const missingPersona = PublishVideoDirectSchema.safeParse(noPersona);
    expect(missingPersona.success).toBe(false);
    expect(JSON.stringify(missingPersona.error?.issues)).toContain('personaId');
    const { firstComment: _firstComment, ...noComment } = base;
    const missingComment = PublishVideoDirectSchema.safeParse(noComment);
    expect(missingComment.success).toBe(false);
    expect(JSON.stringify(missingComment.error?.issues)).toContain('firstComment');
    expect(PublishVideoDirectSchema.safeParse({ ...noComment, provider: 'pinterest', boardId: 'b1', caption: 'pin' }).success).toBe(true);
  });

  it('handlePublishVideoDirect reports the queued slot and says to poll it', async () => {
    const { handlePublishVideoDirect } = await import('../tools.js');
    vi.mocked(mockClient.publishVideoDirect).mockResolvedValue({
      success: true,
      status: 'queued',
      provider: 'youtube',
      slot: { id: 'slot-1', slotAt: '2026-12-11T10:00:00.000Z', status: 'ready' },
      logId: 'log-1',
    });

    const response = await handlePublishVideoDirect(mockClient, {
      provider: 'youtube',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      videoPath: '/tmp/clip.mp4',
      accountIds: ['chan-1', 'chan-2'],
      title: 't',
      description: 'd',
      tags: ['x'],
      privacyStatus: 'unlisted',
    });
    expect(response.isError).toBeUndefined();
    const text = textOf(response);
    expect(text).toContain('Queued for youtube: postId slot-1 is due now (status ready).');
    expect(text).toContain('poll posts (action: get, postId: slot-1)');
    expect(text).toContain('"status":"queued"');
  });

  it('handlePublishVideoDirect surfaces API errors with the structured contract', async () => {
    const { handlePublishVideoDirect } = await import('../tools.js');
    const { ApiError } = await import('../errors.js');
    vi.mocked(mockClient.publishVideoDirect).mockRejectedValue(
      new ApiError('Failed to publish video: 401 Invalid API key.', 'UPLOAD_ERROR', 'accountIds')
    );

    const response = await handlePublishVideoDirect(mockClient, {
      provider: 'instagram',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      videoPath: '/tmp/clip.mp4',
      accountIds: ['ig-1'],
      caption: 'hello',
    });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('"code":"UPLOAD_ERROR"');
  });

  it('handlePublishVideoDirect rejects missing persona and first comment before publishing', async () => {
    const { handlePublishVideoDirect } = await import('../tools.js');
    const missingPersona = await handlePublishVideoDirect(mockClient, {
      provider: 'youtube',
      videoPath: '/tmp/clip.mp4',
      accountIds: ['chan-1'],
      title: 't',
      description: 'd',
      tags: ['x'],
      privacyStatus: 'unlisted',
      firstComment: 'First!',
    } as never);
    expect(missingPersona.isError).toBe(true);
    expect(textOf(missingPersona)).toContain('personaId');
    const missingComment = await handlePublishVideoDirect(mockClient, {
      personaId: PERSONA_ID,
      provider: 'youtube',
      videoPath: '/tmp/clip.mp4',
      accountIds: ['chan-1'],
      title: 't',
      description: 'd',
      tags: ['x'],
      privacyStatus: 'unlisted',
    } as never);
    expect(missingComment.isError).toBe(true);
    expect(textOf(missingComment)).toContain('firstComment');
    expect(mockClient.publishVideoDirect).not.toHaveBeenCalled();
  });

  it('handlePublishVideoDirect forwards the pinterest boardId', async () => {
    const { handlePublishVideoDirect } = await import('../tools.js');
    vi.mocked(mockClient.publishVideoDirect).mockResolvedValue({
      success: true,
      status: 'queued',
      provider: 'pinterest',
      slot: { id: 'slot-1', slotAt: '2026-12-11T10:00:00.000Z', status: 'ready' },
      logId: 'log-1',
    });

    const response = await handlePublishVideoDirect(mockClient, {
      provider: 'pinterest',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      videoPath: '/tmp/clip.mp4',
      accountIds: ['user-9'],
      caption: 'the pin description',
      title: 'My pin',
      boardId: 'b1',
    });
    expect(response.isError).toBeUndefined();
    expect(vi.mocked(mockClient.publishVideoDirect).mock.calls[0][0]).toMatchObject({
      provider: 'pinterest',
      boardId: 'b1',
      title: 'My pin',
    });
    expect(textOf(response)).toContain('Queued for pinterest');
  });
});
