import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n/provider';
import AccountsLoading from '../loading';

describe('AccountsLoading', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('renders the real page frame and a delayed labelled spinner, never a skeleton', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <AccountsLoading />
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('accounts-refresh-profiles')).toBeInTheDocument();
    expect(screen.getByTestId('meta-restricted-notice')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: /./ })).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('status', { name: /./ })).toBeInTheDocument();
  });
});
