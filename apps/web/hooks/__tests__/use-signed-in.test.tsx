import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';

const mockGetSession = vi.fn();
const mockUnsubscribe = vi.fn();
const mockOnAuthStateChange = vi.fn(() => ({
  data: { subscription: { unsubscribe: mockUnsubscribe } },
}));

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: { getSession: mockGetSession, onAuthStateChange: mockOnAuthStateChange },
  }),
}));

import { useSignedIn } from '../use-signed-in';

function Probe(): ReactElement {
  const signedIn = useSignedIn();
  return <p>{signedIn ? 'signed-in' : 'signed-out'}</p>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockOnAuthStateChange.mockReturnValue({
    data: { subscription: { unsubscribe: mockUnsubscribe } },
  });
});

describe('useSignedIn', () => {
  it('reports signed in when a session exists', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
    render(<Probe />);
    await waitFor(() => expect(screen.getByText('signed-in')).toBeInTheDocument());
  });

  it('reports signed out when there is no session', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    render(<Probe />);
    await waitFor(() => expect(mockOnAuthStateChange).toHaveBeenCalled());
    expect(screen.getByText('signed-out')).toBeInTheDocument();
  });

  it('unsubscribes on unmount', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    const { unmount } = render(<Probe />);
    await waitFor(() => expect(mockOnAuthStateChange).toHaveBeenCalled());
    unmount();
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it('never subscribes when the component unmounts mid-fetch', async () => {
    let resolveSession: ((value: unknown) => void) | undefined;
    mockGetSession.mockReturnValue(
      new Promise((resolve) => {
        resolveSession = resolve;
      }),
    );
    const { unmount } = render(<Probe />);
    unmount();
    await act(async () => {
      resolveSession?.({ data: { session: null }, error: null });
    });
    expect(mockOnAuthStateChange).not.toHaveBeenCalled();
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });
});
