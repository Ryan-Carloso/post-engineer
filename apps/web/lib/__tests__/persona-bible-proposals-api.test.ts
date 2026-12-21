import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePersonaPersonalityProposalsQuery } from '../persona-personality-proposals-api';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}

function jsonResponse(data: unknown, status: number): Response {
  return { ok: status < 400, status, json: async () => data } as unknown as Response;
}

describe('usePersonaPersonalityProposalsQuery', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  it('surfaces the server error message with the status', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'The proposal was already decided.' }, 409));
    const { result } = renderHook(() => usePersonaPersonalityProposalsQuery('persona-1'), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Personality proposals request failed with status 409: The proposal was already decided.');
  });

  it('falls back to the status when the body carries no error message', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse(null, 502));
    const { result } = renderHook(() => usePersonaPersonalityProposalsQuery('persona-1'), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Personality proposals request failed with status 502');
  });
});
