import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { connectTelegramAccount } from '../client-telegram.js';
import { PostEngineerClient } from '../client.js';

describe('PostEngineerClient', () => {
  let client: PostEngineerClient;
  const baseUrl = 'https://post-engineer.com';
  const apiKey = 'test-token-123';

  beforeEach(() => {
    vi.restoreAllMocks();
    client = new PostEngineerClient({ apiKey });
  });

  it.each([
    ['missing', undefined],
    ['empty map', {}],
    ['all providers empty', { youtube: [] }],
  ])('createPersona rejects %s accounts before any fetch', async (_label, accounts) => {
    global.fetch = vi.fn();
    await expect(
      client.createPersona({
        accounts,
        name: 'No Binding',
        avatarUrl: 'https://example.com/avatar.png',
        voiceId: 'voice-alloy',
      } as never),
    ).rejects.toThrow(/Select at least one publishing account for this persona/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('updatePersona sends only the given name', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });

    await client.updatePersona({ personaId: 'p-1', name: 'Renamed' });

    const request = vi.mocked(global.fetch).mock.calls[0]?.[1];
    const formData = request?.body as FormData;
    expect([...formData.keys()]).toEqual(['name']);
  });

  it('createPersona posts the name, the AI label and the binding with no photo when no avatarPath is given', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, personaId: 'persona-123' }),
    });

    const result = await client.createPersona({ accounts: { youtube: ['acct-1'] }, name: 'No Photo' });

    expect(global.fetch).toHaveBeenCalledWith(`${baseUrl}/api/persona`, expect.objectContaining({ method: 'POST' }));
    const formData = vi.mocked(global.fetch).mock.calls[0]?.[1]?.body as FormData;
    expect(formData.get('name')).toBe('No Photo');
    expect(JSON.parse(String(formData.get('publishingAccounts')))).toEqual({ youtube: ['acct-1'] });
    expect(formData.has('photo')).toBe(false);
    expect([...formData.keys()].sort()).toEqual(['aiLabel', 'name', 'publishingAccounts']);
    expect(result).toEqual({ success: true, personaId: 'persona-123' });
  });

  it('rejects a malformed create 200 without a personaId', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });
    await expect(client.createPersona({ accounts: { youtube: ['acct-1'] }, name: 'X' })).rejects.toThrow(
      'Malformed response from POST /api/persona',
    );
  });

  it('lists personas successfully', async () => {
    const emptyAccounts = {
      youtube: [],
      instagram: [],
      bluesky: [],
      linkedin: [],
      threads: [],
      facebook: [],
      pinterest: [],
      '3speak': [],
      rumble: [],
      fanvue: [],
      telegram: [],
      tumblr: [],
      wordpress: [], blogger: [],
      ghost: [],

      wordpress: [],

      blogger: [],

      mastodon: [],
      
      
    };
    const mockList = {
      authenticated: true,
      personas: [
        { id: 'p1', name: 'Persona 1', createdAt: '2026-01-01T00:00:00Z', aiLabel: false, boundAccounts: emptyAccounts },
        { id: 'p2', name: 'Persona 2', createdAt: '2026-01-02T00:00:00Z', aiLabel: false, boundAccounts: emptyAccounts },
      ],
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockList),
    });

    const result = await client.listPersonas();
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/persona/list`,
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: `Bearer ${apiKey}`,
        }),
      })
    );
    expect(result).toEqual(mockList);
  });

  it('rejects a malformed list 200 with a partial persona', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, personas: [{ id: 'p1', name: 'Persona 1' }] }),
    });
    await expect(client.listPersonas()).rejects.toThrow(
      'Malformed response from GET /api/persona/list',
    );
  });


  it('throws when updating persona fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 404,
      text: async () => 'Persona not found.',
    });

    await expect(client.updatePersona({ personaId: 'missing' })).rejects.toThrow(
      /Failed to update persona: 404/
    );
  });

  it('lists social accounts successfully', async () => {
    const mockAccounts = {
      authenticated: true,
      refreshPending: false,
      accounts: [
        {
          provider: 'youtube',
          recordId: 'rec-1',
          channelId: 'chan-1',
          channelName: 'Chan',
          connectedAt: 1700000000000,
          lastUsed: 1700000000000,
        },
      ],
      message: 'Accounts retrieved from Supabase',
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockAccounts),
    });

    const result = await client.listSocialAccounts();
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/account`,
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: `Bearer ${apiKey}`,
        }),
      })
    );
    expect(result).toEqual(mockAccounts);
  });

  it('asks for a synchronous refresh when requested', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          authenticated: true,
          refreshPending: false,
          accounts: [
            {
              provider: 'youtube',
              recordId: 'rec-1',
              channelId: 'chan-1',
              channelName: 'Refreshed Chan',
              connectedAt: 1700000000000,
              lastUsed: 1700000000000,
            },
          ],
          message: 'Accounts retrieved from Supabase',
        }),
    });

    const result = await client.listSocialAccounts({ refresh: true });

    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/account?refresh=1`,
      expect.objectContaining({ method: 'GET' })
    );
    expect(result.accounts).toMatchObject([{ channelName: 'Refreshed Chan' }]);
  });

  it('defaults refreshPending when the web build predates the field', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        authenticated: true,
        accounts: [
          {
            provider: 'youtube',
            recordId: 'rec-1',
            channelId: 'chan-1',
            channelName: 'Chan',
            connectedAt: 1700000000000,
            lastUsed: 1700000000000,
          },
        ],
        message: 'Accounts retrieved from Supabase',
      }),
    });

    const result = await client.listSocialAccounts();

    expect(result.refreshPending).toBe(false);
    expect(result.accounts).toHaveLength(1);
  });

  it('lists schedules successfully', async () => {
    const mockSchedules = {
      success: true,
      schedules: [
        {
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
          rumble_account_ids: [],
          fanvue_account_ids: [],
          telegram_account_ids: [],
          tumblr_account_ids: [],
          wordpress_account_ids: [], blogger_account_ids: [],
          ghost_account_ids: [],

          wordpress_account_ids: [],

          blogger_account_ids: [],

          mastodon_account_ids: [],
          
          
          days_of_week: [1, 3, 5],
          start_hour: 9,
          end_hour: 17,
          posts_per_day: 2,
          timezone: 'Europe/Lisbon',
          active: true,
          created_at: '2026-10-01T00:00:00Z',
          publish_mode: 'scheduled',
        },
      ],
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockSchedules),
    });

    const result = await client.listSchedules();
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule`,
      expect.objectContaining({ method: 'GET' })
    );
    expect(result).toEqual(mockSchedules);
  });

  it('lists posts with the default limit', async () => {
    const mockPosts = {
      success: true,
      upcoming: [
        {
          id: 'up-1',
          slot_at: '2026-09-24T10:00:00Z',
          status: 'ready',
          title: 'Next',
          error: null,
          published_at: null,
          schedule_id: 's1',
          postUrl: null,
        },
      ],
      recent: [
        {
          id: 're-1',
          slot_at: '2026-09-20T10:00:00Z',
          status: 'published',
          title: 'Old',
          error: null,
          published_at: '2026-09-20T10:05:00Z',
          schedule_id: 's1',
          postUrl: 'https://post-engineer.com/posts/re-1',
        },
      ],
      hasAnyPost: true,
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockPosts),
    });

    const result = await client.listPosts();
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule/status?limit=20`,
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: `Bearer ${apiKey}`,
        }),
      })
    );
    expect(result).toEqual(mockPosts);
  });

  it('lists posts with a custom limit', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(({ success: true, upcoming: [], recent: [], hasAnyPost: false })),
    });

    await client.listPosts(50);
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule/status?limit=50`,
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('throws a clear error when listing posts fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 401,
      text: async () => 'Unauthorized',
    });

    await expect(client.listPosts()).rejects.toThrow('Failed to list posts: 401 Unauthorized');
  });

  it('cancels a schedule by id', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          success: true,
          cancelledSlotIds: ['slot-1'],
          refunds: [{ postId: 'slot-1', refunded: true, alreadyRefunded: false, reason: 'not_generated' }],
          batchDiscountWithheld: 0,
        }),
    });

    await client.cancelSchedule('sched-1');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule?id=sched-1`,
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('gets one slot by id', async () => {
    const mockSlot = {
      success: true,
      slot: {
        id: 'slot-1',
        scheduleId: 'sched-1',
        slotAt: '2026-10-10T20:00:00Z',
        status: 'ready',
        title: 'Hello',
        error: null,
        publishedAt: null,
        postUrl: null,
        publishLinks: [],
        userNotices: [],
        providerFailures: [],
        firstComment: null,
        commentWarnings: [],
        retry: null,
      },
      schedule: {
        id: 'sched-1',
        personaId: null,
        providers: ['youtube'],
        youtubeAccountIds: [],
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
        tumblrAccountIds: [],
        wordpressAccountIds: [], bloggerAccountIds: [],
        ghostAccountIds: [],

        wordpressAccountIds: [],

        bloggerAccountIds: [],

        mastodonAccountIds: [],
        
        
        timezone: 'UTC',
        publishMode: 'scheduled',
      },
      persona: null,
      script: null,
      metrics: [],
    };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockSlot),
    });

    const result = await client.getSlot('slot-1');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule/slots/slot-1`,
      expect.objectContaining({ method: 'GET' })
    );
    expect(result).toEqual(mockSlot);
  });

  it('updates a slot title with a PATCH body', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, title: 'New title' }),
    });

    await client.updateSlotTitle('slot-1', '  New title  ');
    const [, init] = vi.mocked(global.fetch).mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ title: 'New title' });
  });

  it('PATCHes a trimmed first comment, and rejects clearing it', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, firstComment: 'Link in bio' }),
    });
    await client.updateSlotTitle('slot-1', undefined, '  Link in bio ');
    await expect(client.updateSlotTitle('slot-1', 'T', '   ')).rejects.toThrow(/firstComment cannot be cleared/);
    const bodies = vi.mocked(global.fetch).mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)) as unknown);
    expect(bodies).toEqual([{ firstComment: 'Link in bio' }]);
  });

  it('refuses to update a slot with neither a title nor a first comment', async () => {
    global.fetch = vi.fn();
    await expect(client.updateSlotTitle('slot-1', undefined)).rejects.toThrow('Provide title, firstComment or both');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast on an empty slot title without fetching', async () => {
    global.fetch = vi.fn();
    await expect(client.updateSlotTitle('slot-1', '   ')).rejects.toThrow(
      /title must be a non-empty string/
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('deletes one slot by id', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });

    await client.deleteSlot('slot-1');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule/slots/slot-1`,
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('retries one failed slot by id with a POST', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, status: 'ready' }),
    });

    await expect(client.retrySlot('slot-1')).resolves.toEqual({ success: true, status: 'ready' });
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule/slots/slot-1/retry`,
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('throws a clear error when retrying a slot fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 500,
      text: async () => 'Internal Server Error',
    });

    await expect(client.retrySlot('slot-1')).rejects.toThrow('Failed to retry slot: 500 Internal Server Error');
  });

  it('sets the wake-up of a slot by id with a POST', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, scheduled: true }),
    });

    await expect(client.retrySlotDispatch('slot-1')).resolves.toEqual({ success: true, scheduled: true });
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule/slots/slot-1/dispatch`,
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('throws a clear error when setting the wake-up fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 502,
      text: async () => 'Bad Gateway',
    });

    await expect(client.retrySlotDispatch('slot-1')).rejects.toThrow(
      'Failed to retry slot dispatch: 502 Bad Gateway'
    );
  });

  it('replaces the media of a failed slot with a new upload', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, status: 'ready' }),
    });

    await expect(client.replaceSlotMedia('slot-1', 'upload-1')).resolves.toEqual({ success: true, status: 'ready' });
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/schedule/slots/slot-1/replace-media`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ uploadId: 'upload-1' }) })
    );
  });

  it('throws a clear error when replacing media fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 409,
      text: async () => 'This upload was already used by another post.',
    });

    await expect(client.replaceSlotMedia('slot-1', 'upload-1')).rejects.toThrow(
      'Failed to replace slot media: 409 This upload was already used by another post.'
    );
  });

  it('gets a persona delete preview by persona id', async () => {
    const mockPreview = {
      success: true,
      persona: { id: 'persona-1', name: 'Ava' },
      counts: {
        schedules: 1,
        upcomingSlots: 2,
        publishedSlots: 3,
        failedSlots: 0,
      },
    };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockPreview),
    });

    const result = await client.getPersonaDeletePreview('persona-1');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/persona/delete-preview?personaId=persona-1`,
      expect.objectContaining({ method: 'GET' })
    );
    expect(result).toEqual(mockPreview);
  });

  it('rejects a malformed delete-preview 200 with empty counts', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, persona: { id: 'persona-1', name: 'Ava' }, counts: {} }),
    });
    await expect(client.getPersonaDeletePreview('persona-1')).rejects.toThrow(
      'Malformed response from GET /api/persona/delete-preview',
    );
  });

  it('deletes a persona by id', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });

    await client.deletePersona('persona-1');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/persona?personaId=persona-1`,
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('rejects a malformed delete 200 with a false success flag', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: false }),
    });
    await expect(client.deletePersona('persona-1')).rejects.toThrow(
      'Malformed response from DELETE /api/persona',
    );
  });

  it('disconnects a social account by provider and account id', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });

    await client.disconnectAccount('bluesky', 'did:plc:abc');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/account?provider=bluesky&providerAccountId=did%3Aplc%3Aabc`,
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('fails fast on an unknown provider or empty account id without fetching', async () => {
    global.fetch = vi.fn();
    await expect(client.disconnectAccount('myspace', 'acc-1')).rejects.toThrow(
      /provider must be one of: youtube, instagram, bluesky, linkedin/
    );
    await expect(client.disconnectAccount('youtube', '   ')).rejects.toThrow(
      /providerAccountId must be a non-empty string/
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('PostEngineerClient accounts', () => {
  const baseUrl = 'https://post-engineer.com';
  const apiKey = 'test-token-123';
  let client: PostEngineerClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    client = new PostEngineerClient({ apiKey });
  });

  it('gets the OAuth connect URL for a provider', async () => {
    const mockResponse = {
      success: true,
      auth_url: 'https://www.instagram.com/oauth/authorize?state=abc',
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockResponse),
    });

    const result = await client.getOAuthConnectUrl('instagram');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/account/connect-url`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ provider: 'instagram' }),
      })
    );
    expect(result).toEqual(mockResponse);
  });

  it('throws a clear error when the connect-url request fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 401,
      text: async () => 'Authentication required.',
    });

    await expect(client.getOAuthConnectUrl('youtube')).rejects.toThrow(
      /Failed to get OAuth connect URL: 401/
    );
  });

  it('connects a Bluesky account with handle + app password', async () => {
    const mockResponse = { success: true, accountId: 'acc-1', did: 'did:plc:xyz' };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockResponse),
    });

    const result = await client.connectBlueskyAccount('user.bsky.social', 'app-password-123');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/bluesky-connect`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ handle: 'user.bsky.social', appPassword: 'app-password-123' }),
      })
    );
    expect(result).toEqual(mockResponse);
  });

  it('throws a clear error when the Bluesky connect request fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 400,
      text: async () => 'Invalid handle or app password.',
    });

    await expect(
      client.connectBlueskyAccount('user.bsky.social', 'wrong')
    ).rejects.toThrow(/Failed to connect Bluesky account: 400/);
  });

  it('connects a 3Speak account with username + posting key', async () => {
    const mockResponse = { success: true, accountId: 'acc-1', username: 'alice' };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockResponse),
    });

    const result = await client.connectThreespeakAccount('alice', '5Kposting-key-123');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/threespeak-connect`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ username: 'alice', postingKey: '5Kposting-key-123' }),
      })
    );
    expect(result).toEqual(mockResponse);
  });

  it('throws a clear error when the 3Speak connect request fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 422,
      text: async () => 'Invalid Hive posting key.',
    });

    await expect(
      client.connectThreespeakAccount('alice', 'wrong')
    ).rejects.toThrow(/Failed to connect 3Speak account: 422/);
  });

  it('connects a Rumble account with channelId + accessToken', async () => {
    const mockResponse = { success: true, accountId: 'acc-1', channelId: 'chan-1' };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockResponse),
    });

    const result = await client.connectRumbleAccount('chan-1', 'a'.repeat(40));
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/rumble-connect`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ channelId: 'chan-1', accessToken: 'a'.repeat(40) }),
      })
    );
    expect(result).toEqual(mockResponse);
  });

  it('throws a clear error when the Rumble connect request fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 400,
      text: async () => 'Rumble access token must be the 40-character token issued by Rumble.',
    });

    await expect(
      client.connectRumbleAccount('chan-1', 'wrong')
    ).rejects.toThrow(/Failed to connect Rumble account: 400/);
  });

  it('connects a Telegram account with botToken + chatId + chatType', async () => {
    const mockResponse = {
      success: true,
      accountId: 'acc-tg',
      chatId: '-1001234567890',
      chatType: 'group',
      title: 'Maria Group',
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockResponse),
    });

    const botToken = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const result = await connectTelegramAccount(client, botToken, '-1001234567890', 'group');
    expect(global.fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/telegram-connect`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ botToken, chatId: '-1001234567890', chatType: 'group' }),
      })
    );
    expect(result).toEqual(mockResponse);
  });

  it('redacts the bot token from a Telegram connect failure', async () => {
    const botToken = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 422,
      text: async () => `Telegram rejected the bot token ${botToken}.`,
    });

    const error = await connectTelegramAccount(client, botToken, '-1001234567890', 'channel').catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('Failed to connect Telegram account: 422');
    expect((error as Error).message).not.toContain(botToken);
  });
});

describe('PostEngineerClient configuration', () => {
  it('uses the default production URL when no override is given', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, personas: [] }),
    });
    const c = new PostEngineerClient({ apiKey: 'k' });
    await c.listPersonas();
    expect(global.fetch).toHaveBeenCalledWith(
      'https://post-engineer.com/api/persona/list',
      expect.anything()
    );
  });

  it('accepts a baseUrl override via options', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, personas: [] }),
    });
    const c = new PostEngineerClient({ apiKey: 'k', baseUrl: 'https://staging.example.test' });
    await c.listPersonas();
    expect(global.fetch).toHaveBeenCalledWith(
      'https://staging.example.test/api/persona/list',
      expect.anything()
    );
  });

  it('accepts a baseUrl override via POST_ENGINEER_API_URL', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, personas: [] }),
    });
    const c = new PostEngineerClient({ apiKey: 'k' });
    const prev = process.env.POST_ENGINEER_API_URL;
    process.env.POST_ENGINEER_API_URL = 'https://env.example.test';
    try {
      const c2 = new PostEngineerClient({ apiKey: 'k' });
      await c2.listPersonas();
      expect(global.fetch).toHaveBeenCalledWith(
        'https://env.example.test/api/persona/list',
        expect.anything()
      );
    } finally {
      if (prev === undefined) delete process.env.POST_ENGINEER_API_URL;
      else process.env.POST_ENGINEER_API_URL = prev;
    }
    void c;
  });

  it('never echoes the Bluesky app password when the API error body reflects the payload', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 400,
      text: async () => `{"error":"invalid appPassword value 'hunter2-secret'"}`,
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    const error = await c.connectBlueskyAccount('user.bsky.social', 'hunter2-secret').catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain('hunter2-secret');
    expect((error as Error).message).toContain('[redacted]');
  });

  it('never echoes the percent-encoded Bluesky app password either', async () => {
    const password = 'p@ss word/123';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 400,
      text: async () => `{"error":"bad value '${encodeURIComponent(password)}'"}`,
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    const error = await c.connectBlueskyAccount('user.bsky.social', password).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(encodeURIComponent(password));
    expect((error as Error).message).toContain('[redacted]');
  });

  it('never echoes the JSON-escaped Bluesky app password either', async () => {
    const password = 'p@ss"word\\123';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 400,
      text: async () => `{"error":"bad value '${JSON.stringify(password).slice(1, -1)}'"}`,
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    const error = await c.connectBlueskyAccount('user.bsky.social', password).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(JSON.stringify(password).slice(1, -1));
    expect((error as Error).message).not.toContain(password);
    expect((error as Error).message).toContain('[redacted]');
  });

  it('never echoes the 3Speak posting key when the API error body reflects the payload', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 422,
      text: async () => `{"error":"invalid postingKey value '5Ksecret-key'"}`,
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    const error = await c.connectThreespeakAccount('alice', '5Ksecret-key').catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain('5Ksecret-key');
    expect((error as Error).message).toContain('[redacted]');
  });

  it('never echoes the Rumble access token when the API error body reflects the payload', async () => {
    const token = 'a'.repeat(40);
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 400,
      text: async () => `{"error":"invalid accessToken value '${token}'"}`,
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    const error = await c.connectRumbleAccount('chan-1', token).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(token);
    expect((error as Error).message).toContain('[redacted]');
  });

  it('rejects a malformed accounts 200 instead of listing a partial account', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, refreshPending: false, accounts: [{ provider: 'youtube', channelId: 'chan-1' }], message: 'ok' }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).listSocialAccounts()).rejects.toThrow('Malformed response from GET /api/account');
  });

  it('rejects a malformed connect-url 200', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).getOAuthConnectUrl('instagram')).rejects.toThrow('Malformed response from POST /api/account/connect-url');
  });

  it('rejects a malformed Bluesky connect 200', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, accountId: 'acc-1' }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).connectBlueskyAccount('user.bsky.social', 'app-password-123')).rejects.toThrow(
      'Malformed response from POST /api/bluesky-connect',
    );
  });

  it('rejects a malformed disconnect 200', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: false }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).disconnectAccount('youtube', 'chan-1')).rejects.toThrow('Malformed response from DELETE /api/account');
  });

  it('rejects a malformed schedules 200 instead of listing a partial row', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, schedules: [{ id: 'sched-1' }] }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).listSchedules()).rejects.toThrow('Malformed response from GET /api/schedule');
  });

  it('rejects a malformed posts 200 with a raw DB status instead of a presented one', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          success: true,
          upcoming: [{ id: 'up-1', slot_at: '2026-09-24T10:00:00Z', status: 'pending' }],
          recent: [],
        }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).listPosts()).rejects.toThrow('Malformed response from GET /api/schedule/status');
  });

  it('rejects a malformed cancel 200 without the cancel facts', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).cancelSchedule('sched-1')).rejects.toThrow('Malformed response from DELETE /api/schedule');
  });

  it('rejects a malformed slot 200 instead of presenting a partial detail', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, slot: { id: 'slot-1', title: 'Hello' } }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).getSlot('slot-1')).rejects.toThrow('Malformed response from GET /api/schedule/slots/:slotId');
  });

  it('rejects a malformed title update 200 with a wrong-typed title', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true, title: 42 }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).updateSlotTitle('slot-1', 'New')).rejects.toThrow('Malformed response from PATCH /api/schedule/slots/:slotId');
  });

  it('rejects a malformed slot delete 200', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: false }),
    });

    await expect(new PostEngineerClient({ apiKey: 'k' }).deleteSlot('slot-1')).rejects.toThrow('Malformed response from DELETE /api/schedule/slots/:slotId');
  });

  it('rejects a non-http(s) POST_ENGINEER_API_URL override', () => {
    expect(() => new PostEngineerClient({ apiKey: 'k', baseUrl: 'javascript:alert(1)' })).toThrow(
      /POST_ENGINEER_API_URL/
    );
    expect(() => new PostEngineerClient({ apiKey: 'k', baseUrl: 'not-a-url' })).toThrow(
      /POST_ENGINEER_API_URL/
    );
  });

  it('rejects non-loopback http: base URLs (bearer key would travel in cleartext)', () => {
    expect(() => new PostEngineerClient({ apiKey: 'k', baseUrl: 'http://staging.example.com' })).toThrow(
      /POST_ENGINEER_API_URL/
    );
    expect(() => new PostEngineerClient({ apiKey: 'k', baseUrl: 'http://localhost:3000' })).not.toThrow();
    expect(() => new PostEngineerClient({ apiKey: 'k', baseUrl: 'http://127.0.0.1:8080' })).not.toThrow();
  });

  it('never echoes credentials embedded in a rejected base URL', () => {
    let message = '';
    try {
      new PostEngineerClient({ apiKey: 'k', baseUrl: 'javascript://user:s3cret@example.com/x' });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/POST_ENGINEER_API_URL/);
    expect(message).not.toContain('s3cret');
  });

  it('cancelSchedule reports an empty 204 as a malformed response', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
      text: async () => '',
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    await expect(c.cancelSchedule('sched-123')).rejects.toThrow(
      'Malformed response from DELETE /api/schedule',
    );
  });

  it('listPersonas reports an empty 200 body as a malformed response', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '',
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    await expect(c.listPersonas()).rejects.toThrow(
      'Malformed response from GET /api/persona/list',
    );
  });

  it('rejects a 200 response with a non-JSON body instead of reporting success', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '<html>proxy error page</html>',
    });

    const c = new PostEngineerClient({ apiKey: 'k' });
    await expect(c.cancelSchedule('sched-123')).rejects.toThrow(/not valid JSON/);
  });

  it('drops credentials embedded in the base URL userinfo', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, personas: [] }),
    });

    const c = new PostEngineerClient({ apiKey: 'k', baseUrl: 'https://user:pass@api.example.com/' });
    await c.listPersonas();
    expect(global.fetch).toHaveBeenCalledWith('https://api.example.com/api/persona/list', expect.anything());
  });

  it('strips a trailing slash from the base URL override', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, personas: [] }),
    });

    const c = new PostEngineerClient({ apiKey: 'k', baseUrl: 'https://staging.example.com/' });
    await c.listPersonas();
    expect(global.fetch).toHaveBeenCalledWith(
      'https://staging.example.com/api/persona/list',
      expect.anything()
    );
  });

  it('sends an abort signal so hung requests cannot block forever', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ authenticated: true, personas: [] }),
    });
    const c = new PostEngineerClient({ apiKey: 'k' });
    await c.listPersonas();
    const init = vi.mocked(global.fetch).mock.calls[0]?.[1] as RequestInit | undefined;
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('PostEngineerClient error truncation', () => {
  it('truncates long upstream error bodies', async () => {
    const longBody = 'x'.repeat(5000);
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, headers: new Headers(),
      status: 500,
      text: async () => longBody,
    });
    const c = new PostEngineerClient({ apiKey: 'k' });
    await expect(c.listPersonas()).rejects.toThrow(/Failed to list personas: 500 /);
    try {
      await c.listPersonas();
    } catch (error) {
      expect((error as Error).message.length).toBeLessThan(1000);
    }
  });
});

function mockFetchJson(body: unknown): void {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  });
}

describe('PostEngineerClient request timeouts', () => {
  let client: PostEngineerClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    client = new PostEngineerClient({ apiKey: 'test-token-123' });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ success: true }),
    });
  });

  it('listPersonas uses the default timeout', async () => {
    mockFetchJson({ authenticated: true, personas: [] });
    const timeouts: number[] = [];
    const realTimeout = AbortSignal.timeout;
    const spy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms: number) => {
        timeouts.push(ms);
        return realTimeout(ms);
      });
    try {
      await client.listPersonas();
    } finally {
      spy.mockRestore();
    }
    expect(timeouts).toEqual([30_000]);
  });

});

describe('publishVideoDirect', () => {
  const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
  const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';
  const POST_ID = '44444444-4444-4444-8444-444444444444';
  const SIGNED_URL = 'https://bucket.example/direct-uploads/clip.mp4?X-Amz-Signature=secret';
  let client: PostEngineerClient;
  const baseUrl = 'https://post-engineer.com';
  const apiKey = 'test-token-123';
  const tempDirs: string[] = [];
  let putStatus = 200;

  function reply(body: unknown, status = 200) {
    return { ok: status < 400, status, text: async () => JSON.stringify(body), body: null };
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    putStatus = 200;
    client = new PostEngineerClient({ apiKey });
    global.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target === SIGNED_URL) return reply({}, putStatus);
      if (target.endsWith('/api/videos/upload-url')) {
        return reply({ success: true, uploadId: UPLOAD_ID, signedUrl: SIGNED_URL, token: 't', storagePath: 'p', expiresAt: '2026-12-11T10:15:00Z', maxBytes: 209715200 });
      }
      if (target.endsWith(`/api/videos/uploads/${UPLOAD_ID}/complete`)) {
        return reply({ success: true, uploadId: UPLOAD_ID, status: 'ready', contentType: 'video/mp4', sizeBytes: 8 });
      }
      if (target.endsWith('/api/videos/publish-by-id')) {
        const body = JSON.parse(String(init?.body)) as { provider: string };
        return reply({ success: true, status: 'queued', provider: body.provider, slot: { id: POST_ID, slotAt: '2026-12-11T10:00:00.000Z', status: 'ready' }, logId: 'log-1' });
      }
      return reply({ error: 'unexpected' }, 500);
    }) as unknown as typeof fetch;
  });

  afterEach(async () => {
    const { rm } = await import('node:fs/promises');
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function writeTempVideo(name: string, size = 8): Promise<string> {
    const { mkdtempSync } = await import('node:fs');
    const { writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'pe-mcp-video-test-'));
    tempDirs.push(dir);
    const path = join(dir, name);
    await writeFile(path, Buffer.alloc(size, 0x00));
    return path;
  }

  function calls(): Array<{ url: string; init: RequestInit | undefined }> {
    return vi.mocked(global.fetch).mock.calls.map(([url, init]) => ({ url: String(url), init }));
  }

  function publishBody(): Record<string, unknown> {
    const call = calls().find((entry) => entry.url.endsWith('/api/videos/publish-by-id'));
    return JSON.parse(String(call?.init?.body)) as Record<string, unknown>;
  }

  const youtubeInput = (videoPath: string) => ({
    provider: 'youtube' as const,
    personaId: PERSONA_ID,
    firstComment: 'First!',
    videoPath,
    accountIds: ['chan-1'],
    title: 'My video',
    description: 'A description',
    tags: ['tech', 'ai'],
    privacyStatus: 'unlisted' as const,
  });

  it('uploads the file by signed URL, completes it and queues it through publish-by-id', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    const result = await client.publishVideoDirect(youtubeInput(videoPath));

    expect(calls().map((entry) => entry.url)).toEqual([
      `${baseUrl}/api/videos/upload-url`,
      SIGNED_URL,
      `${baseUrl}/api/videos/uploads/${UPLOAD_ID}/complete`,
      `${baseUrl}/api/videos/publish-by-id`,
    ]);
    expect(JSON.parse(String(calls()[0]?.init?.body))).toEqual({ contentType: 'video/mp4', sizeBytes: 8 });
    const put = calls()[1]?.init;
    expect(put?.method).toBe('PUT');
    expect(new Headers(put?.headers).get('content-type')).toBe('video/mp4');
    expect(new Headers(put?.headers).get('authorization')).toBeNull();
    expect((put?.body as Blob).size).toBe(8);
    expect(publishBody()).toEqual({
      personaId: PERSONA_ID,
      uploadId: UPLOAD_ID,
      provider: 'youtube',
      accountIds: ['chan-1'],
      title: 'My video',
      description: 'A description',
      tags: ['tech', 'ai'],
      privacyStatus: 'unlisted',
      firstComment: 'First!',
    });
    expect(result).toEqual({
      success: true,
      status: 'queued',
      provider: 'youtube',
      slot: { id: POST_ID, slotAt: '2026-12-11T10:00:00.000Z', status: 'ready' },
      logId: 'log-1',
    });
  });

  it('never calls the retired multipart route', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await client.publishVideoDirect(youtubeInput(videoPath));
    expect(calls().some((entry) => entry.url.includes('/api/upload-content'))).toBe(false);
  });

  it('declares video/quicktime for a .mov file', async () => {
    const videoPath = await writeTempVideo('clip.MOV');
    await client.publishVideoDirect(youtubeInput(videoPath));
    expect(JSON.parse(String(calls()[0]?.init?.body))).toEqual({ contentType: 'video/quicktime', sizeBytes: 8 });
    expect(new Headers(calls()[1]?.init?.headers).get('content-type')).toBe('video/quicktime');
  });

  it('sends the caption for caption networks', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await client.publishVideoDirect({ provider: 'instagram', personaId: PERSONA_ID, firstComment: 'First!', videoPath, accountIds: ['ig-1', 'ig-2'], caption: 'hello world' });
    expect(publishBody()).toEqual({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1', 'ig-2'], caption: 'hello world', firstComment: 'First!' });
  });

  it('sends pinterest the board, title and the description, falling back to the caption', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await client.publishVideoDirect({ provider: 'pinterest', personaId: PERSONA_ID, videoPath, accountIds: ['pin-1'], title: 'Pin', caption: 'cap', boardId: 'board-1' });
    expect(publishBody()).toEqual({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, provider: 'pinterest', accountIds: ['pin-1'], title: 'Pin', description: 'cap', caption: 'cap', boardId: 'board-1' });
  });

  it('sends title and description for rumble', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await client.publishVideoDirect({ provider: 'rumble', personaId: PERSONA_ID, videoPath, accountIds: ['chan-1'], title: 'T', description: 'D' });
    expect(publishBody()).toEqual({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, provider: 'rumble', accountIds: ['chan-1'], title: 'T', description: 'D' });
  });

  it('stops before completing when storage refuses the PUT, without echoing the signed URL', async () => {
    putStatus = 403;
    const videoPath = await writeTempVideo('clip.mp4');
    const failure = client.publishVideoDirect(youtubeInput(videoPath));
    await expect(failure).rejects.toThrow(/HTTP 403/);
    await expect(failure).rejects.not.toThrow(/X-Amz-Signature|bucket\.example/);
    expect(calls().some((entry) => entry.url.endsWith('/complete') || entry.url.endsWith('/publish-by-id'))).toBe(false);
  });

  it('fails fast for pinterest without a boardId or any copy, without fetching', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await expect(
      client.publishVideoDirect({ provider: 'pinterest', personaId: PERSONA_ID, videoPath, accountIds: ['pin-1'], caption: 'c' }),
    ).rejects.toThrow(/boardId is required for pinterest/);
    await expect(
      client.publishVideoDirect({ provider: 'pinterest', personaId: PERSONA_ID, videoPath, accountIds: ['pin-1'], boardId: 'b' }),
    ).rejects.toThrow(/description or caption is required for pinterest/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast when the rumble or fanvue title or description is missing, without fetching', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await expect(
      client.publishVideoDirect({ provider: 'rumble', personaId: PERSONA_ID, videoPath, accountIds: ['chan-1'], description: 'A description' }),
    ).rejects.toThrow(/title is required for rumble/);
    await expect(
      client.publishVideoDirect({ provider: 'rumble', personaId: PERSONA_ID, videoPath, accountIds: ['chan-1'], title: 'My video' }),
    ).rejects.toThrow(/description is required for rumble/);
    await expect(
      client.publishVideoDirect({ provider: 'fanvue', personaId: PERSONA_ID, videoPath, accountIds: ['f-1'], description: 'D' }),
    ).rejects.toThrow(/title is required for fanvue/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast on an unknown provider without fetching', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await expect(
      client.publishVideoDirect({
        provider: 'tiktok' as 'youtube',
        personaId: PERSONA_ID,
        firstComment: 'First!',
        videoPath,
        accountIds: ['acc-1'],
      })
    ).rejects.toThrow(/provider/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast when the video file does not exist', async () => {
    await expect(client.publishVideoDirect(youtubeInput('/tmp/does-not-exist-pe-mcp.mp4'))).rejects.toThrow(
      /Failed to read video/
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast on an empty file', async () => {
    const videoPath = await writeTempVideo('clip.mp4', 0);
    await expect(client.publishVideoDirect(youtubeInput(videoPath))).rejects.toThrow(/is empty/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast without fetching when the video exceeds the 200 MB server limit', async () => {
    const { truncate } = await import('node:fs/promises');
    const { VideoTooLargeError } = await import('../errors.js');
    const videoPath = await writeTempVideo('huge.mp4');
    await truncate(videoPath, 200 * 1024 * 1024 + 1);
    const failure = client.publishVideoDirect(youtubeInput(videoPath));
    await expect(failure).rejects.toBeInstanceOf(VideoTooLargeError);
    await expect(failure).rejects.toThrow(/200 MB/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('names the 200 MB server limit in the video size error', async () => {
    const { VideoTooLargeError } = await import('../errors.js');
    expect(new VideoTooLargeError('/tmp/clip.mp4', 200 * 1024 * 1024 + 1).message).toMatch(/200 MB/);
  });

  it('fails fast when the extension is not a supported video type', async () => {
    const videoPath = await writeTempVideo('clip.avi');
    await expect(client.publishVideoDirect(youtubeInput(videoPath))).rejects.toThrow(/Unsupported video extension/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast for youtube when title, description, tags, or privacyStatus are missing', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    const base = youtubeInput(videoPath);
    for (const field of ['title', 'description', 'tags', 'privacyStatus'] as const) {
      const input = { ...base, [field]: undefined };
      await expect(client.publishVideoDirect(input)).rejects.toThrow(new RegExp(`${field} is required for youtube`));
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast for instagram, bluesky, and linkedin when caption is missing', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    for (const provider of ['instagram', 'bluesky', 'linkedin'] as const) {
      await expect(
        client.publishVideoDirect({ provider, personaId: PERSONA_ID, firstComment: 'First!', videoPath, accountIds: ['acc-1'] })
      ).rejects.toThrow(/caption is required/);
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fails fast when no account ids are given', async () => {
    const videoPath = await writeTempVideo('clip.mp4');
    await expect(
      client.publishVideoDirect({ ...youtubeInput(videoPath), accountIds: [] })
    ).rejects.toThrow(/At least one account ID/);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
