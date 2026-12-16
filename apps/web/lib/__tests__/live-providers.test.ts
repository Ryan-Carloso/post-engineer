import { describe, expect, it, vi } from 'vitest';
import {
  createFacebookLive,
  createYouTubeLive,
  endFacebookLive,
  endYouTubeLive,
  splitStreamUrl,
} from '@/lib/live-providers';
import { scrubLiveSecrets } from '@/lib/live-scrub';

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
