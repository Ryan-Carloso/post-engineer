import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useMuteAttentionMutation } from '../api-attention-mute';
import type { ScheduleRange } from '../schedule-range';

const KEY = ['schedule-range', 'home', 'from', 'to', true] as const;
const CAUSE = { provider: '3speak', accountId: 'hive-1', code: 'rc_quota' as const };
const MUTE = { ...CAUSE, accountName: 'projeto' };

function setup(mutes: ScheduleRange['mutes']) {
  const client = new QueryClient();
  client.setQueryData<ScheduleRange>(KEY, { slots: [], truncated: false, dismissals: [], mutes });
  function Providers({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  const { result } = renderHook(() => useMuteAttentionMutation(), { wrapper: Providers });
  return { result, mutes: () => client.getQueryData<ScheduleRange>(KEY)?.mutes };
}

function answer(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
}

describe('useMuteAttentionMutation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('mutes at once and sends the cause', async () => {
    answer(200, { success: true });
    const { result, mutes } = setup([]);
    act(() => result.current.mutate({ cause: CAUSE, muted: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mutes()).toEqual([{ ...CAUSE, accountName: null }]);
    expect(fetch).toHaveBeenCalledWith('/api/schedule/attention/mute', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ ...CAUSE, muted: true }),
    }));
  });

  it('turns a mute back off', async () => {
    answer(200, { success: true });
    const { result, mutes } = setup([MUTE]);
    act(() => result.current.mutate({ cause: CAUSE, muted: false }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mutes()).toEqual([]);
  });

  it.each([[500, { success: false }], [200, { success: false }]])('restores the mutes when the answer is %s %o', async (status, body) => {
    answer(status, body);
    const { result, mutes } = setup([MUTE]);
    act(() => result.current.mutate({ cause: CAUSE, muted: false }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mutes()).toEqual([MUTE]);
  });
});
