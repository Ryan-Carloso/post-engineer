import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fetchReadyScripts, useReadyScriptsQuery } from '../video-scripts-client';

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

  it('loads the ready scripts of one persona through the query hook', async () => {
    const fetchMock = vi.fn(async () => Response.json({ success: true, scripts: [], truncated: false }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);

    const { result } = renderHook(() => useReadyScriptsQuery('persona-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual({ scripts: [], truncated: false });
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts?status=ready&personaId=persona-1');
  });
});
