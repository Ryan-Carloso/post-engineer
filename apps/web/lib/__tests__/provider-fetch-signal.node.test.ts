import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFanvuePost } from '@/lib/fanvue-posts';
import { publishFacebookMedia } from '@/lib/facebook';
import { createLinkedInMemberPost, uploadLinkedInImage } from '@/lib/linkedin';
import { publishPinterestImage } from '@/lib/pinterest';
import { uploadRumbleVideo } from '@/lib/rumble';
import { publishToTelegram } from '@/lib/telegram';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

const fetchMock = vi.fn<typeof fetch>();

function callSignal(): { signal: AbortSignal; abort: () => void } {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort() };
}

function requestSignals(): AbortSignal[] {
  return fetchMock.mock.calls
    .map(([, init]) => (init as RequestInit | undefined)?.signal)
    .filter((signal): signal is AbortSignal => signal instanceof AbortSignal);
}

function expectEveryRequestAborts(abort: () => void): void {
  const signals = requestSignals();
  expect(signals.length).toBeGreaterThan(0);
  abort();
  for (const signal of signals) expect(signal.aborted).toBe(true);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async () => json({}));
});

describe('a provider request combines the call signal with its own timeout', () => {
  it('Facebook', async () => {
    fetchMock.mockImplementation(async () => json({ id: 'p1', permalink_url: '/p1' }));
    const { signal, abort } = callSignal();
    await publishFacebookMedia({
      pageAccessToken: 'page-tok',
      pageId: '111',
      media: { kind: 'video', url: 'https://s.example/v.mp4' },
      description: 'hi',
      signal,
      onPermalinkError: () => undefined,
    });
    expectEveryRequestAborts(abort);
  });

  it('Telegram', async () => {
    fetchMock.mockImplementation(async () => json({ ok: true, result: { message_id: 1, chat: { id: '-1001' } } }));
    const { signal, abort } = callSignal();
    await publishToTelegram({
      botToken: '123456789:abcdefghijklmnopqrstuvwxyz123456789',
      chatId: '-1001',
      kind: 'photo',
      file: new Blob([PNG], { type: 'image/png' }),
      filename: 'photo.png',
      caption: 'hello',
      signal,
    });
    expectEveryRequestAborts(abort);
  });

  it('Rumble', async () => {
    fetchMock.mockImplementation(async () => json({ video_id: 'v1' }));
    const { signal, abort } = callSignal();
    await uploadRumbleVideo({
      accessToken: 'a'.repeat(40),
      channelId: 'c1',
      title: 'My video',
      description: 'The description',
      video: new Blob([MP4], { type: 'video/mp4' }),
      filename: 'clip.mp4',
      contentType: 'video/mp4',
      signal,
    });
    expectEveryRequestAborts(abort);
  });

  it('Pinterest', async () => {
    fetchMock.mockImplementation(async () => json({ id: 'pin-1' }));
    const { signal, abort } = callSignal();
    await publishPinterestImage({
      accessToken: 'at-1',
      boardId: 'board-1',
      image: Buffer.from(PNG),
      contentType: 'image/png',
      title: 'My pin',
      description: 'The description',
      signal,
    });
    expectEveryRequestAborts(abort);
  });

  it('Fanvue', async () => {
    fetchMock.mockImplementation(async () => json({ uuid: 'post-1' }));
    const { signal, abort } = callSignal();
    await createFanvuePost({ accessToken: 'at-1', mediaUuid: 'media-1', text: 'My post', signal });
    expectEveryRequestAborts(abort);
  });

  it('LinkedIn', async () => {
    fetchMock.mockImplementation(async () => json({ value: { uploadUrl: 'https://li.example/put', image: 'urn:li:image:1' } }));
    const { signal, abort } = callSignal();
    await uploadLinkedInImage('tok-1', 'urn:li:person:1', PNG, signal);
    expectEveryRequestAborts(abort);

    vi.clearAllMocks();
    fetchMock.mockImplementation(async () => new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:1' } }));
    const posted = callSignal();
    await createLinkedInMemberPost('tok-1', '1', 'urn:li:image:1', 'My post', posted.signal);
    expectEveryRequestAborts(posted.abort);
  });
});
