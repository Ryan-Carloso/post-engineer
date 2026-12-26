import { createRequire } from 'node:module';
import { OAuth2Client } from 'google-auth-library';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: () => 'log-1', info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const ANALYTICS_API = 'googleapis/build/src/apis/youtubeAnalytics/index.js';
const range = { videoId: 'abc_DEF-123', startDate: '2026-10-01', endDate: '2026-10-08' };

function loadedGoogleApis(): string[] {
  const names = Object.keys(createRequire(import.meta.url).cache).flatMap((path) => {
    const match = /[\\/]googleapis[\\/]build[\\/]src[\\/](?:apis[\\/]([^\\/]+)|index\.js)/.exec(path);
    return match === null ? [] : [match[1] ?? 'index'];
  });
  return [...new Set(names)].sort();
}

afterEach(() => {
  vi.doUnmock(ANALYTICS_API);
  vi.resetModules();
});

describe('googleapis loading', () => {
  it('loads no Google API on import and only the YouTube one for a client', async () => {
    const { getYouTubeClient } = await import('@/lib/youtube');
    await import('@/lib/youtube-analytics');
    expect(loadedGoogleApis()).toEqual([]);

    const client = await getYouTubeClient(new OAuth2Client());
    expect(typeof client.videos.list).toBe('function');
    expect(loadedGoogleApis()).toEqual(['youtube']);
  });

  it('does not report a failed API import as a rejected token', async () => {
    vi.doMock(ANALYTICS_API, () => {
      throw new Error('Cannot find module');
    });
    const { AnalyticsAuthError, queryVideoStats } = await import('@/lib/youtube-analytics');
    const { isUnauthorizedError } = await import('@/lib/account-break');

    const failure: unknown = await queryVideoStats(new OAuth2Client(), range).then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(AnalyticsAuthError);
    expect(isUnauthorizedError(failure)).toBe(false);
  });
});
