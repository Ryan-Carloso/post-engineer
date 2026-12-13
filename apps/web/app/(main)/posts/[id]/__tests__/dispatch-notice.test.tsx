import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const mockT = vi.fn((key: string) => key);

vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  return {
    I18nProvider,
    useI18n: vi.fn(() => ({ t: mockT, locale: 'en', setLocale: vi.fn() })),
  };
});

const retryState = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
  isError: false,
}));

vi.mock('@/lib/api-slot-dispatch', () => ({
  useSlotDispatchRetryMutation: vi.fn(() => retryState),
}));

import { DispatchNotice, NativeYouTubeScheduleNotice } from '../dispatch-notice';
import { useSlotDispatchRetryMutation } from '@/lib/api-slot-dispatch';

describe('DispatchNotice', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    retryState.isPending = false;
    retryState.isError = false;
  });

  it('tells the owner the post is not scheduled and offers the retry', () => {
    render(<DispatchNotice slotId="slot-1" />);

    expect(screen.getByTestId('dispatch-notice')).toBeInTheDocument();
    expect(screen.getByText('posts.dispatchMissingLabel')).toBeInTheDocument();
    expect(screen.getByText('posts.dispatchMissingHint')).toBeInTheDocument();
    expect(screen.getByTestId('dispatch-retry')).toHaveTextContent('posts.dispatchRetry');
    expect(screen.queryByTestId('dispatch-retry-error')).not.toBeInTheDocument();
  });

  it('sets the wake-up for this slot when the button is pressed', async () => {
    render(<DispatchNotice slotId="slot-1" />);

    await userEvent.click(screen.getByTestId('dispatch-retry'));

    expect(useSlotDispatchRetryMutation).toHaveBeenCalledWith('slot-1');
    expect(retryState.mutate).toHaveBeenCalledTimes(1);
  });

  it('shows the pending label and a disabled button while the retry runs', () => {
    retryState.isPending = true;
    render(<DispatchNotice slotId="slot-1" />);

    const button = screen.getByTestId('dispatch-retry');
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('posts.dispatchRetryPending');
  });

  it('shows the failure when the alarm still cannot be set', async () => {
    retryState.isError = true;
    render(<DispatchNotice slotId="slot-1" />);

    await waitFor(() => expect(screen.getByTestId('dispatch-retry-error')).toBeInTheDocument());
    expect(screen.getByTestId('dispatch-retry-error')).toHaveTextContent('posts.dispatchRetryError');
  });
});

describe('NativeYouTubeScheduleNotice', () => {
  it('says the video is scheduled on YouTube for the local time', () => {
    render(<NativeYouTubeScheduleNotice publishAt="2026-12-15T15:00:00.000Z" timezone="America/Sao_Paulo" locale="pt" />);
    expect(screen.getByTestId('native-youtube-schedule')).toHaveTextContent('posts.nativeScheduled');
    expect(screen.queryByTestId('dispatch-notice')).not.toBeInTheDocument();
  });
});
