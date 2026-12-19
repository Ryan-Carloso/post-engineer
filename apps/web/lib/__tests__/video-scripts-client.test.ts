import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchReadyScripts } from '../video-scripts-client';

describe('fetchReadyScripts', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the queued scripts and whether the list was cut', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, scripts: [], truncated: true })));
    await expect(fetchReadyScripts()).resolves.toEqual({ scripts: [], truncated: true });
  });

  it.each([
    ['a failed status', new Response('{}', { status: 500 })],
    ['a malformed body', Response.json({ success: true })],
  ])('throws on %s', async (_label, response) => {
    vi.stubGlobal('fetch', vi.fn(async () => response));
    await expect(fetchReadyScripts()).rejects.toThrow();
  });
});
