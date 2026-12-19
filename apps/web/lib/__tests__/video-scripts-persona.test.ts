import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchReadyScripts } from '@/lib/video-scripts-client';

describe('fetchReadyScripts', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [undefined, '/api/scripts?status=ready'],
    ['p-1', '/api/scripts?status=ready&personaId=p-1'],
  ])('asks for the queued scripts of persona %s', async (personaId, url) => {
    const fetchMock = vi.fn(async () => Response.json({ success: true, scripts: [], truncated: false }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchReadyScripts(personaId);
    expect(fetchMock).toHaveBeenCalledWith(url);
  });
});
