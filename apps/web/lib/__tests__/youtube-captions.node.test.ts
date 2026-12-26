import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockList, mockDownload, mockYoutube } = vi.hoisted(() => {
  const mockList = vi.fn();
  const mockDownload = vi.fn();
  const mockYoutube = vi.fn(() => ({ captions: { list: mockList, download: mockDownload } }));
  return { mockList, mockDownload, mockYoutube };
});

vi.mock('googleapis/build/src/apis/youtube/index.js', () => ({ youtube: mockYoutube }));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: () => 'log-1', info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  CAPTION_TEXT_MAX_STORAGE_DAYS,
  downloadCaptionTrack,
  isYouTubeVideoId,
  listCaptionTracks,
  pickAutoCaptionTrack,
  probeAutoCaption,
  type CaptionTrack,
} from '@/lib/youtube-captions';

const client = {} as never;
const VIDEO = 'dQw4w9WgXcQ';
const SRT = '1\n00:00:00,000 --> 00:00:02,000\nola pessoal\n';

function item(id: string, snippet: Record<string, unknown> = {}) {
  return {
    kind: 'youtube#caption',
    etag: `etag-${id}`,
    id,
    snippet: {
      videoId: VIDEO,
      language: 'pt',
      name: '',
      trackKind: 'asr',
      status: 'serving',
      lastUpdated: '2026-12-19T10:00:00.123Z',
      isDraft: false,
      isCC: false,
      audioTrackType: 'unknown',
      ...snippet,
    },
  };
}

function track(id: string, overrides: Partial<CaptionTrack> = {}): CaptionTrack {
  return {
    id,
    language: 'pt',
    trackKind: 'asr',
    status: 'serving',
    lastUpdated: '2026-12-19T10:00:00.123Z',
    isDraft: false,
    ...overrides,
  };
}

function apiError(status: number, reason: string | null, message: string): Error {
  const error = new Error(message);
  const errors = reason === null ? [] : [{ message, domain: 'youtube.caption', reason }];
  Object.assign(error, {
    status,
    response: { status, data: JSON.stringify({ error: { code: status, message, errors } }) },
  });
  return error;
}

function jsonApiError(status: number, reason: string, message: string): Error {
  const error = new Error(message);
  Object.assign(error, {
    status,
    response: { status, data: { error: { code: status, message, errors: [{ message, domain: 'global', reason }] } } },
  });
  return error;
}

beforeEach(() => {
  mockList.mockReset();
  mockDownload.mockReset();
});

describe('youtube-captions constants', () => {
  it('keeps the 30-day caption rule', () => {
    expect(CAPTION_TEXT_MAX_STORAGE_DAYS).toBe(30);
  });

  it('accepts only 11-character YouTube video ids', () => {
    expect(isYouTubeVideoId(VIDEO)).toBe(true);
    expect(isYouTubeVideoId('abc_DEF-123')).toBe(true);
    expect(isYouTubeVideoId('short')).toBe(false);
    expect(isYouTubeVideoId('dQw4w9WgXcQx')).toBe(false);
    expect(isYouTubeVideoId('dQw4w9WgXc!')).toBe(false);
  });
});

describe('listCaptionTracks', () => {
  it('lists the snippet part of one video and keeps only the typed fields', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [item('asr-1'), item('std-1', { trackKind: 'standard', language: 'en' })] } });
    await expect(listCaptionTracks(client, VIDEO)).resolves.toEqual([
      track('asr-1'),
      track('std-1', { trackKind: 'standard', language: 'en' }),
    ]);
    expect(mockList).toHaveBeenCalledWith({ part: ['snippet'], videoId: VIDEO }, { timeout: 15_000, retry: false });
  });

  it('returns an empty list when the video has no tracks', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [] } });
    await expect(listCaptionTracks(client, VIDEO)).resolves.toEqual([]);
  });

  it('rejects an unknown track kind instead of defaulting it', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [item('x', { trackKind: 'karaoke' })] } });
    await expect(listCaptionTracks(client, VIDEO)).rejects.toThrow(/unexpected shape/);
  });

  it('reads a response without items as no tracks, as YouTube omits items when there are none', async () => {
    mockList.mockResolvedValueOnce({ data: {} });
    await expect(listCaptionTracks(client, VIDEO)).resolves.toEqual([]);
  });

  it('rejects malformed items and a track with a missing field', async () => {
    mockList.mockResolvedValueOnce({ data: { items: 'none' } });
    await expect(listCaptionTracks(client, VIDEO)).rejects.toThrow(/unexpected shape/);
    const broken = item('x');
    delete (broken.snippet as Record<string, unknown>).isDraft;
    mockList.mockResolvedValueOnce({ data: { items: [broken] } });
    await expect(listCaptionTracks(client, VIDEO)).rejects.toThrow(/isDraft/);
  });

  it('rejects a track that belongs to another video', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [item('x', { videoId: 'aaaaaaaaaaa' })] } });
    await expect(listCaptionTracks(client, VIDEO)).rejects.toThrow(/of video aaaaaaaaaaa, not dQw4w9WgXcQ/);
  });

  it('refuses a malformed video id before calling YouTube', async () => {
    await expect(listCaptionTracks(client, 'bad id')).rejects.toThrow(/Invalid YouTube video id/);
    expect(mockList).not.toHaveBeenCalled();
  });
});

describe('pickAutoCaptionTrack', () => {
  it('picks the serving ASR track', () => {
    const asr = track('asr-1');
    expect(pickAutoCaptionTrack([track('std', { trackKind: 'standard' }), asr])).toBe(asr);
  });

  it('returns null when the ASR track is still syncing or absent', () => {
    expect(pickAutoCaptionTrack([track('asr-1', { status: 'syncing' })])).toBeNull();
    expect(pickAutoCaptionTrack([track('asr-1', { status: 'failed' })])).toBeNull();
    expect(pickAutoCaptionTrack([track('std', { trackKind: 'standard' }), track('f', { trackKind: 'forced' })])).toBeNull();
    expect(pickAutoCaptionTrack([])).toBeNull();
  });
});

describe('downloadCaptionTrack', () => {
  it('downloads the track as text in the asked format', async () => {
    mockDownload.mockResolvedValueOnce({ data: SRT });
    await expect(downloadCaptionTrack(client, 'asr-1', 'srt')).resolves.toBe(SRT);
    expect(mockDownload).toHaveBeenCalledWith(
      { id: 'asr-1', tfmt: 'srt' },
      { responseType: 'text', timeout: 30_000, retry: false },
    );
  });

  it('rejects a body that is not text or is empty', async () => {
    mockDownload.mockResolvedValueOnce({ data: { not: 'text' } });
    await expect(downloadCaptionTrack(client, 'asr-1', 'vtt')).rejects.toThrow(/returned object, not caption text/);
    mockDownload.mockResolvedValueOnce({ data: '  \n' });
    await expect(downloadCaptionTrack(client, 'asr-1', 'vtt')).rejects.toThrow(/empty vtt file/);
  });

  it('refuses an empty track id', async () => {
    await expect(downloadCaptionTrack(client, '', 'srt')).rejects.toThrow(/track id is required/);
    expect(mockDownload).not.toHaveBeenCalled();
  });
});

describe('probeAutoCaption', () => {
  it('returns the serving ASR track and its text', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [item('std', { trackKind: 'standard' }), item('asr-1')] } });
    mockDownload.mockResolvedValueOnce({ data: SRT });
    await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({
      kind: 'ok',
      tracks: [track('std', { trackKind: 'standard' }), track('asr-1')],
      track: track('asr-1'),
      format: 'srt',
      text: SRT,
    });
    expect(mockDownload).toHaveBeenCalledWith({ id: 'asr-1', tfmt: 'srt' }, expect.anything());
  });

  it('reports not_ready without downloading when no ASR track serves yet', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [item('asr-1', { status: 'syncing' })] } });
    await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({
      kind: 'not_ready',
      tracks: [track('asr-1', { status: 'syncing' })],
    });
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('maps a 403 insufficient-scope error to scope_missing', async () => {
    mockList.mockRejectedValueOnce(apiError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.'));
    await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({ kind: 'scope_missing' });
  });

  it('reads the scope reason from a text body even when the message does not say so', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [item('asr-1')] } });
    mockDownload.mockRejectedValueOnce(apiError(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'Request failed with status code 403'));
    await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({ kind: 'scope_missing' });
  });

  it('maps a 403 forbidden reason in the raw JSON text body to forbidden', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [item('asr-1')] } });
    mockDownload.mockRejectedValueOnce(apiError(403, 'forbidden', 'Request failed with status code 403'));
    await expect(probeAutoCaption(client, VIDEO, 'vtt')).resolves.toEqual({ kind: 'forbidden' });
  });

  it('maps a 403 forbidden reason in a parsed JSON body to forbidden', async () => {
    mockList.mockRejectedValueOnce(jsonApiError(403, 'forbidden', 'The permissions associated with the request are not sufficient.'));
    await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({ kind: 'forbidden' });
  });

  it.each(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded'])(
    'maps a 403 %s to quota_exceeded, not forbidden',
    async (reason) => {
      mockList.mockResolvedValueOnce({ data: { items: [item('asr-1')] } });
      mockDownload.mockRejectedValueOnce(apiError(403, reason, 'Request failed with status code 403'));
      await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({ kind: 'quota_exceeded' });
      mockList.mockRejectedValueOnce(jsonApiError(403, reason, 'quota'));
      await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({ kind: 'quota_exceeded' });
    },
  );

  it('rethrows a 403 with another reason, no reason, or a body that is not JSON', async () => {
    const signup = apiError(403, 'youtubeSignupRequired', 'Request failed with status code 403');
    mockList.mockRejectedValueOnce(signup);
    await expect(probeAutoCaption(client, VIDEO, 'srt')).rejects.toBe(signup);
    const bare = apiError(403, null, 'Request failed with status code 403');
    mockList.mockRejectedValueOnce(bare);
    await expect(probeAutoCaption(client, VIDEO, 'srt')).rejects.toBe(bare);
    const html = new Error('Request failed with status code 403');
    Object.assign(html, { status: 403, response: { status: 403, data: '<html>Forbidden</html>' } });
    mockList.mockResolvedValueOnce({ data: { items: [item('asr-1')] } });
    mockDownload.mockRejectedValueOnce(html);
    await expect(probeAutoCaption(client, VIDEO, 'srt')).rejects.toBe(html);
  });

  it('classifies by status, not message: a scope-sounding 404 is still not_found', async () => {
    mockList.mockRejectedValueOnce(apiError(404, 'videoNotFound', 'insufficient permission wording'));
    await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({ kind: 'not_found' });
    mockList.mockResolvedValueOnce({ data: { items: [item('asr-1')] } });
    mockDownload.mockRejectedValueOnce(apiError(404, 'captionNotFound', 'Not Found'));
    await expect(probeAutoCaption(client, VIDEO, 'srt')).resolves.toEqual({ kind: 'not_found' });
  });

  it('rethrows other failures and malformed responses', async () => {
    const unauthorized = apiError(401, 'authError', 'Invalid Credentials');
    mockList.mockRejectedValueOnce(unauthorized);
    await expect(probeAutoCaption(client, VIDEO, 'srt')).rejects.toBe(unauthorized);
    mockList.mockResolvedValueOnce({ data: { items: [{ id: 'asr-1' }] } });
    await expect(probeAutoCaption(client, VIDEO, 'srt')).rejects.toThrow(/unexpected shape/);
  });
});
