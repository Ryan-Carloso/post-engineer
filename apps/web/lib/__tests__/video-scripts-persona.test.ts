import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchDraftScripts } from '@/lib/video-scripts-client';

describe('fetchDraftScripts', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [undefined, '/api/scripts?status=draft'],
    ['p-1', '/api/scripts?status=draft&personaId=p-1'],
  ])('asks for the drafts of persona %s', async (personaId, url) => {
    const fetchMock = vi.fn(async () => Response.json({ success: true, scripts: [], truncated: false }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchDraftScripts(personaId);
    expect(fetchMock).toHaveBeenCalledWith(url);
  });
});
