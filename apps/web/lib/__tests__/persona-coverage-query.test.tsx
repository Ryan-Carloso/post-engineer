import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { usePersonaCoverageQuery } from '../persona-coverage-query';

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

describe('usePersonaCoverageQuery', () => {
  it('fetches and narrows a successful coverage payload', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      success: true,
      boundProviders: ['youtube', 'blogger', 'not-a-provider'],
      recentProviders: ['youtube'],
      providersAtSameTime: ['mastodon', 'nope'],
      pinterestHasBoard: true,
      gaps: [
        { provider: 'blogger', reason: null },
        { provider: 'pinterest', reason: 'no-board' },
        { provider: 'nope', reason: null },
        { provider: 'tumblr', reason: 'something-else' },
        'junk',
      ],
    }));
    const { result } = renderHook(() => usePersonaCoverageQuery('p1'));
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/persona/coverage?personaId=p1',
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(result.current.data).toEqual({
      success: true,
      boundProviders: ['youtube', 'blogger'],
      recentProviders: ['youtube'],
      providersAtSameTime: ['mastodon'],
      pinterestHasBoard: true,
      gaps: [
        { provider: 'blogger', reason: null },
        { provider: 'pinterest', reason: 'no-board' },
        { provider: 'tumblr', reason: null },
      ],
    });
  });

  it('asks for the posts around the time of the post', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, false, 503));
    const { result } = renderHook(() => usePersonaCoverageQuery('p1', '2026-12-28T18:00:00.000Z'));
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/persona/coverage?personaId=p1&at=2026-12-28T18%3A00%3A00.000Z',
      expect.objectContaining({ signal: expect.anything() }),
    );
  });

  it('reports an http failure with its status', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, false, 503));
    const { result } = renderHook(() => usePersonaCoverageQuery('p1'));
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({ success: false, error: 'status 503' });
  });

  it('reports an unexpected payload shape', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: false }));
    const { result } = renderHook(() => usePersonaCoverageQuery('p1'));
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({ success: false, error: 'unexpected response' });
  });

  it('reports a network error message', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePersonaCoverageQuery('p1'));
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({ success: false, error: 'offline' });
  });

  it('drops the previous persona result when the persona id changes', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      success: true,
      boundProviders: ['youtube'],
      recentProviders: ['youtube'],
      pinterestHasBoard: false,
      gaps: [],
    }));
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => usePersonaCoverageQuery(id),
      { initialProps: { id: 'p1' } },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    rerender({ id: 'p2' });
    expect(result.current.data).toBeUndefined();
  });

  it('does not fetch without a persona id', async () => {
    const { result } = renderHook(() => usePersonaCoverageQuery(null));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });
});
