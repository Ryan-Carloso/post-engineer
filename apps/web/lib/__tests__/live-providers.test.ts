import { describe, expect, it, vi } from 'vitest';
import {
  createFacebookLive,
  createKickLive,
  createYouTubeLive,
  endFacebookLive,
  endYouTubeLive,
  splitStreamUrl,
} from '@/lib/live-providers';
import { liveErrorMessage, scrubLiveSecrets } from '@/lib/live-scrub';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const NOW = new Date('2026-12-16T12:00:00.000Z');

describe('createYouTubeLive', () => {
  it('creates a non-reusable stream, binds it, and returns the rtmps connection', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('/liveBroadcasts?')) return jsonResponse({ id: 'broadcast-1' });
      if (url.includes('/liveStreams?')) {
        return jsonResponse({
          id: 'stream-1',
          cdn: {
            ingestionInfo: {
              ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
              rtmpsIngestionAddress: 'rtmps://a.rtmps.youtube.com/live2',
              streamName: 'yt-secret-key',
            },
          },
        });
      }
      return jsonResponse({ id: 'broadcast-1' });
    });
    const created = await createYouTubeLive({
      accessToken: 'token-1',
      accountId: 'channel-1',
      title: 'Live title',
      description: 'Live description',
      now: NOW,
      fetchFn: fetchFn as never,
    });
    expect(created).toEqual({
      externalId: 'broadcast-1',
      externalStreamId: 'stream-1',
      permalink: 'https://www.youtube.com/watch?v=broadcast-1',
      connection: { streamUrl: 'rtmps://a.rtmps.youtube.com/live2', streamKey: 'yt-secret-key' },
    });
    expect(calls.map((call) => call.url)).toEqual([
      'https://youtube.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails',
      'https://youtube.googleapis.com/youtube/v3/liveStreams?part=snippet,cdn,contentDetails',
      'https://youtube.googleapis.com/youtube/v3/liveBroadcasts/bind?id=broadcast-1&streamId=stream-1&part=id%2CcontentDetails',
    ]);
    const broadcastBody = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
    expect(broadcastBody).toMatchObject({
      snippet: { title: 'Live title', description: 'Live description', scheduledStartTime: NOW.toISOString() },
      status: { privacyStatus: 'public' },
      contentDetails: { enableAutoStart: true, enableAutoStop: true },
    });
    const streamBody = JSON.parse(String(calls[1]?.init.body)) as Record<string, unknown>;
    expect(streamBody).toMatchObject({ contentDetails: { isReusable: false } });
    for (const call of calls) {
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
      expect((call.init.headers as Record<string, string>).Authorization).toBe('Bearer token-1');
    }
  });

  it('deletes the broadcast and scrubs keys from the error when binding fails', async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      urls.push(`${init.method} ${url}`);
      if (url.includes('/liveBroadcasts?') && init.method === 'POST') return jsonResponse({ id: 'broadcast-1' });
      if (url.includes('/liveStreams?')) {
        return jsonResponse({
          id: 'stream-1',
          cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: 'yt-secret-key' } },
        });
      }
      if (url.includes('/bind')) {
        return jsonResponse(
          { error: { message: 'bind failed for rtmps://a.rtmps.youtube.com/live2/yt-secret-key with token-1' } },
          403,
        );
      }
      return jsonResponse({});
    });
    await expect(
      createYouTubeLive({
        accessToken: 'token-1',
        accountId: 'channel-1',
        title: 'Live',
        description: '',
        now: NOW,
        fetchFn: fetchFn as never,
      }),
    ).rejects.toThrow(/bind failed/);
    await expect(
      createYouTubeLive({
        accessToken: 'token-1',
        accountId: 'channel-1',
        title: 'Live',
        description: '',
        now: NOW,
        fetchFn: fetchFn as never,
      }),
    ).rejects.not.toThrow(/yt-secret-key|token-1/);
    expect(urls.some((url) => url.startsWith('DELETE '))).toBe(true);
  });

  it('ends the broadcast with a complete transition', async () => {
    const fetchFn = vi.fn(async (_url: string) => jsonResponse({ id: 'broadcast-1', status: { lifeCycleStatus: 'complete' } }));
    await endYouTubeLive('token-1', 'broadcast-1', fetchFn as never);
    expect(fetchFn.mock.calls[0]?.[0]).toContain('/liveBroadcasts/transition?id=broadcast-1&broadcastStatus=complete');
  });
});

describe('createFacebookLive', () => {
  it('creates a LIVE_NOW page live and splits secure_stream_url into url and key', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        id: 'live-1',
        secure_stream_url: 'rtmps://live-api-s.facebook.com:443/rtmp/fb-secret-key',
        permalink_url: '/page/videos/live-1',
      }),
    );
    const created = await createFacebookLive({
      accessToken: 'page-token',
      accountId: 'page-1',
      title: 'Live title',
      description: 'Live description',
      now: NOW,
      fetchFn: fetchFn as never,
    });
    expect(created).toEqual({
      externalId: 'live-1',
      externalStreamId: null,
      permalink: 'https://www.facebook.com/page/videos/live-1',
      connection: { streamUrl: 'rtmps://live-api-s.facebook.com:443/rtmp', streamKey: 'fb-secret-key' },
    });
    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toContain('/page-1/live_videos');
    const params = new URLSearchParams(String(call[1].body));
    expect(params.get('status')).toBe('LIVE_NOW');
    expect(params.get('title')).toBe('Live title');
  });

  it('scrubs the stream url and token from provider errors', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(
        { error: { message: 'nope rtmps://live-api-s.facebook.com:443/rtmp/fb-secret-key page-token' } },
        400,
      ),
    );
    const attempt = createFacebookLive({
      accessToken: 'page-token',
      accountId: 'page-1',
      title: 'Live',
      description: '',
      now: NOW,
      fetchFn: fetchFn as never,
    });
    await expect(attempt).rejects.not.toThrow(/fb-secret-key|page-token/);
  });

  it('ends the live with end_live_video=true', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ success: true }));
    await endFacebookLive('page-token', 'live-1', fetchFn as never);
    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toContain('/live-1');
    expect(new URLSearchParams(String(call[1].body)).get('end_live_video')).toBe('true');
  });
});

describe('splitStreamUrl and scrubLiveSecrets', () => {
  it('rejects unusable stream urls', () => {
    expect(splitStreamUrl('https://example.com/key')).toBeNull();
    expect(splitStreamUrl('rtmps://host/')).toBeNull();
    expect(splitStreamUrl('rtmps://host/rtmp/key')).toEqual({
      streamUrl: 'rtmps://host/rtmp',
      streamKey: 'key',
    });
  });

  it('redacts rtmp urls, key fields, bearer tokens and known secrets', () => {
    const cleaned = scrubLiveSecrets(
      'failed rtmps://a.rtmps.youtube.com/live2/yt-key streamKey=abc123 Authorization: Bearer tok123 known-secret',
      ['known-secret'],
    );
    expect(cleaned).not.toContain('yt-key');
    expect(cleaned).not.toContain('abc123');
    expect(cleaned).not.toContain('tok123');
    expect(cleaned).not.toContain('known-secret');
  });
});

describe('createYouTubeLive failures', () => {
  const input = {
    accessToken: 'token-1',
    accountId: 'channel-1',
    title: 'Live',
    description: '',
    now: NOW,
  };

  it('fails without deleting anything when the broadcast has no id', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({}));
    await expect(createYouTubeLive({ ...input, fetchFn: fetchFn as never })).rejects.toThrow(
      'YOUTUBE_LIVE_CREATE_FAILED: missing broadcast id',
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('deletes the broadcast when the stream ingestion info is missing', async () => {
    const methods: string[] = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      methods.push(`${init.method} ${url}`);
      if (url.includes('/liveBroadcasts?') && init.method === 'POST') return jsonResponse({ id: 'broadcast-1' });
      return jsonResponse({ id: 'stream-1' });
    });
    await expect(createYouTubeLive({ ...input, fetchFn: fetchFn as never })).rejects.toThrow(
      'YOUTUBE_LIVE_CREATE_FAILED: missing stream ingestion info',
    );
    expect(methods.some((entry) => entry.startsWith('DELETE '))).toBe(true);
  });

  it('falls back to the plain ingestion address when no rtmps address is returned', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/liveBroadcasts?')) return jsonResponse({ id: 'broadcast-1' });
      if (url.includes('/liveStreams?')) {
        return jsonResponse({
          id: 'stream-1',
          cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: 'yt-key' } },
        });
      }
      return jsonResponse({ id: 'broadcast-1' });
    });
    const created = await createYouTubeLive({ ...input, fetchFn: fetchFn as never });
    expect(created.connection).toEqual({ streamUrl: 'rtmp://a.rtmp.youtube.com/live2', streamKey: 'yt-key' });
  });

  it('reports the status when the error body has no message', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: {} }, 503));
    await expect(createYouTubeLive({ ...input, fetchFn: fetchFn as never })).rejects.toThrow(
      'YOUTUBE_LIVE_CREATE_FAILED: status 503',
    );
  });

  it('rejects a non-object success body and a non-JSON error body', async () => {
    const arrayBody = vi.fn(async () => jsonResponse(['nope']));
    await expect(createYouTubeLive({ ...input, fetchFn: arrayBody as never })).rejects.toThrow(
      'YOUTUBE_LIVE_CREATE_FAILED: invalid response body',
    );
    const htmlError = vi.fn(
      async () => new Response('<html>bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
    );
    await expect(createYouTubeLive({ ...input, fetchFn: htmlError as never })).rejects.toThrow(
      'YOUTUBE_LIVE_CREATE_FAILED: status 502',
    );
  });
});

describe('createFacebookLive failures and permalinks', () => {
  const input = {
    accessToken: 'page-token',
    accountId: 'page-1',
    title: 'Live',
    description: '',
    now: NOW,
  };

  it('fails when the live id or stream url is missing', async () => {
    const noId = vi.fn(async () => jsonResponse({ secure_stream_url: 'rtmps://host/rtmp/key' }));
    await expect(createFacebookLive({ ...input, fetchFn: noId as never })).rejects.toThrow(
      'FACEBOOK_LIVE_CREATE_FAILED: missing live id or stream url',
    );
    const noUrl = vi.fn(async () => jsonResponse({ id: 'live-1' }));
    await expect(createFacebookLive({ ...input, fetchFn: noUrl as never })).rejects.toThrow(
      'FACEBOOK_LIVE_CREATE_FAILED: missing live id or stream url',
    );
  });

  it('fails when the stream url cannot be split into url and key', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ id: 'live-1', secure_stream_url: 'https://example.com/key' }),
    );
    await expect(createFacebookLive({ ...input, fetchFn: fetchFn as never })).rejects.toThrow(
      'FACEBOOK_LIVE_CREATE_FAILED: unusable stream url',
    );
  });

  it('keeps absolute permalinks, roots bare permalinks, and allows a missing permalink', async () => {
    const absolute = vi.fn(async () =>
      jsonResponse({
        id: 'live-1',
        secure_stream_url: 'rtmps://host/rtmp/key',
        permalink_url: 'https://www.facebook.com/page/videos/live-1',
      }),
    );
    await expect(createFacebookLive({ ...input, fetchFn: absolute as never })).resolves.toMatchObject({
      permalink: 'https://www.facebook.com/page/videos/live-1',
    });
    const bare = vi.fn(async () =>
      jsonResponse({ id: 'live-1', secure_stream_url: 'rtmps://host/rtmp/key', permalink_url: 'page/videos/live-1' }),
    );
    await expect(createFacebookLive({ ...input, fetchFn: bare as never })).resolves.toMatchObject({
      permalink: 'https://www.facebook.com/page/videos/live-1',
    });
    const missing = vi.fn(async () =>
      jsonResponse({ id: 'live-1', secure_stream_url: 'rtmps://host/rtmp/key' }),
    );
    await expect(createFacebookLive({ ...input, fetchFn: missing as never })).resolves.toMatchObject({
      permalink: null,
    });
  });

  it('rejects stream urls with no key segment', () => {
    expect(splitStreamUrl('rtmps://host')).toBeNull();
    expect(splitStreamUrl('rtmp:///key')).toBeNull();
    expect(splitStreamUrl('rtmp://host/rtmp/key')).toEqual({ streamUrl: 'rtmp://host/rtmp', streamKey: 'key' });
  });
});

describe('liveErrorMessage', () => {
  it('scrubs stream fields and truncates long provider errors', () => {
    const cleaned = liveErrorMessage(
      new Error('failed stream_url=rtmps://host/rtmp/key stream-name: abc123 ' + 'x'.repeat(600)),
    );
    expect(cleaned).not.toContain('abc123');
    expect(cleaned).not.toContain('rtmps://');
    expect(cleaned).toHaveLength(500);
  });

  it('answers a generic message for non-error throws', () => {
    expect(liveErrorMessage('boom')).toBe('Unknown error');
    expect(liveErrorMessage(null)).toBe('Unknown error');
  });
});

describe('provider partial-failure cleanup', () => {
  it('deletes the youtube stream as well as the broadcast when binding fails', async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      urls.push(`${init.method} ${url}`);
      if (url.includes('/liveBroadcasts?') && init.method === 'POST') return jsonResponse({ id: 'broadcast-1' });
      if (url.includes('/liveStreams?') && init.method === 'POST') {
        return jsonResponse({
          id: 'stream-1',
          cdn: { ingestionInfo: { rtmpsIngestionAddress: 'rtmps://a.rtmps.youtube.com/live2', streamName: 'yt-key' } },
        });
      }
      if (url.includes('/bind')) return jsonResponse({ error: { message: 'bind failed' } }, 403);
      return jsonResponse({});
    });
    await expect(
      createYouTubeLive({
        accessToken: 'token-1',
        accountId: 'channel-1',
        title: 'Live',
        description: '',
        now: NOW,
        fetchFn: fetchFn as never,
      }),
    ).rejects.toThrow(/bind failed/);
    expect(urls).toContain('DELETE https://youtube.googleapis.com/youtube/v3/liveBroadcasts?id=broadcast-1');
    expect(urls).toContain('DELETE https://youtube.googleapis.com/youtube/v3/liveStreams?id=stream-1');
  });

  it('ends the facebook live it created when the stream url is unusable or missing', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const unusable = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      if (url.includes('/live_videos')) {
        return jsonResponse({ id: 'live-1', secure_stream_url: 'https://example.com/key' });
      }
      return jsonResponse({ success: true });
    });
    await expect(
      createFacebookLive({
        accessToken: 'page-token',
        accountId: 'page-1',
        title: 'Live',
        description: '',
        now: NOW,
        fetchFn: unusable as never,
      }),
    ).rejects.toThrow('FACEBOOK_LIVE_CREATE_FAILED: unusable stream url');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toContain('/live-1');
    expect(new URLSearchParams(calls[1]?.body).get('end_live_video')).toBe('true');

    calls.length = 0;
    const missingUrl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      if (url.includes('/live_videos')) return jsonResponse({ id: 'live-2' });
      return jsonResponse({ success: true });
    });
    await expect(
      createFacebookLive({
        accessToken: 'page-token',
        accountId: 'page-1',
        title: 'Live',
        description: '',
        now: NOW,
        fetchFn: missingUrl as never,
      }),
    ).rejects.toThrow('FACEBOOK_LIVE_CREATE_FAILED: missing live id or stream url');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toContain('/live-2');
  });

  it('does not try to end a facebook live when no live id came back', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ secure_stream_url: 'rtmps://host/rtmp/key' }));
    await expect(
      createFacebookLive({
        accessToken: 'page-token',
        accountId: 'page-1',
        title: 'Live',
        description: '',
        now: NOW,
        fetchFn: fetchFn as never,
      }),
    ).rejects.toThrow('FACEBOOK_LIVE_CREATE_FAILED: missing live id or stream url');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('liveErrorMessage path scrubbing', () => {
  it('redacts absolute local paths from stored provider errors', () => {
    const cleaned = liveErrorMessage(new Error('failed reading /home/runner/work/post-engineer/secret.txt'));
    expect(cleaned).not.toContain('/home/runner');
    expect(cleaned).toContain('<path>/secret.txt');
  });
});


describe('createKickLive', () => {
  it('reads the channel connection and pushes the title before returning it', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (init.method === 'PATCH') return new Response(null, { status: 204 });
      return jsonResponse({
        data: [
          {
            broadcaster_user_id: 12345,
            slug: 'streamer',
            stream_title: 'Old',
            category: { id: 15, name: 'Just Chatting', thumbnail: '' },
            stream: { url: 'rtmps://ingest.kick.example/app', key: 'kick-key', is_live: false, viewer_count: 0 },
          },
        ],
      });
    });
    const created = await createKickLive({
      accessToken: 'token-1',
      accountId: '12345',
      title: 'Live title',
      description: '',
      now: NOW,
      categoryId: 15,
      fetchFn: fetchFn as never,
    });
    expect(created).toEqual({
      externalId: '12345',
      externalStreamId: null,
      permalink: 'https://kick.com/streamer',
      connection: { streamUrl: 'rtmps://ingest.kick.example/app', streamKey: 'kick-key' },
    });
    expect(calls.map((call) => `${call.init.method ?? 'GET'} ${call.url}`)).toEqual([
      'GET https://api.kick.com/public/v1/channels',
      'PATCH https://api.kick.com/public/v1/channels',
    ]);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ stream_title: 'Live title', category_id: 15 });
  });

  it('fails with a reconnect hint and no title push when the key is gated by scope', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: [
          {
            broadcaster_user_id: 12345,
            slug: 'streamer',
            stream_title: '',
            category: { id: 0, name: '', thumbnail: '' },
            stream: { url: 'rtmps://ingest.kick.example/app', is_live: false, viewer_count: 0 },
          },
        ],
      }),
    );
    await expect(
      createKickLive({
        accessToken: 'token-1',
        accountId: '12345',
        title: 'Live title',
        description: '',
        now: NOW,
        fetchFn: fetchFn as never,
      }),
    ).rejects.toThrow('stream key read permission');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
