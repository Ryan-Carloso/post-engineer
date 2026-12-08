import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useScheduleRangeQuery } from '../schedule-range';

vi.mock('@/lib/supabase/client', () => ({ createSupabaseClient: () => ({ auth: { getSession: vi.fn() } }) }));

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

function slot(id: string, slotAt: string) {
  return { id, schedule_id: 's1', slot_at: slotAt, status: 'ready', title: 'Topic', error: null, published_at: null };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const JUNE = { monthKey: '2030-06', from: '2030-06-01T00:00:00.000Z', to: '2030-07-01T00:00:00.000Z' };
const JULY = { monthKey: '2030-07', from: '2030-07-01T00:00:00.000Z', to: '2030-08-01T00:00:00.000Z' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useScheduleRangeQuery', () => {
  it('keeps the previous month on screen while the next month loads', async () => {
    const julyResponse = deferred<Response>();
    const fetchMock = vi.fn((url: string) =>
      url.includes(`from=${encodeURIComponent(JULY.from)}`)
        ? julyResponse.promise
        : Promise.resolve(jsonResponse({ success: true, slots: [slot('june', '2030-06-05T12:00:00.000Z')], truncated: false })),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }

    const { result, rerender } = renderHook(
      (range: typeof JUNE) => useScheduleRangeQuery(range.monthKey, range.from, range.to, true),
      { wrapper: Wrapper, initialProps: JUNE },
    );

    await waitFor(() => expect(result.current.data?.slots.map((item) => item.id)).toEqual(['june']));
    expect(result.current.isPlaceholderData).toBe(false);

    rerender(JULY);

    await waitFor(() => expect(result.current.isPlaceholderData).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data?.slots.map((item) => item.id)).toEqual(['june']);

    julyResponse.resolve(
      jsonResponse({ success: true, slots: [slot('july', '2030-07-05T12:00:00.000Z')], truncated: false }),
    );

    await waitFor(() => expect(result.current.data?.slots.map((item) => item.id)).toEqual(['july']));
    expect(result.current.isPlaceholderData).toBe(false);
  });
});
