import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/account-card-telemetry', () => ({
  reportAccountDisconnectFailed: vi.fn(),
  reportAccountCardDisplay: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  useDisconnectAccountMutation: vi.fn(() => ({ mutateAsync: vi.fn().mockResolvedValue({ success: true }), isPending: false })),
}));

import { I18nProvider } from '@/lib/i18n/provider';
import { ProviderAccountsSection } from '../provider-accounts-section';

const refetch = vi.fn();

function renderSection(locale: 'en' | 'pt', error: { message: string } | null) {
  window.localStorage.setItem('social-hub-locale', locale);
  return render(
    <I18nProvider>
      <ProviderAccountsSection
        provider="youtube"
        icon={<span data-testid="provider-icon" />}
        labelKey="accounts.youtubeLabel"
        descriptionKey="accounts.youtubeDescription"
        query={{ data: undefined, isLoading: false, error, refetch }}
        renderAccount={() => null}
        onConnect={() => {}}
      />
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('ProviderAccountsSection load error', () => {
  it('shows the localized error in English instead of the raw message', async () => {
    renderSection('en', { message: 'Account request failed with status 408' });
    expect(await screen.findByText('We could not load the accounts.')).toBeInTheDocument();
    expect(screen.queryByText('Account request failed with status 408')).not.toBeInTheDocument();
  });

  it('shows the localized error in Portuguese instead of the raw message', async () => {
    renderSection('pt', { message: 'Account request failed with status 408' });
    expect(await screen.findByText('Não foi possível carregar as contas.')).toBeInTheDocument();
    expect(screen.queryByText('Account request failed with status 408')).not.toBeInTheDocument();
  });

  it('retries the query when the retry button is clicked', async () => {
    renderSection('en', { message: 'Account request failed with status 408' });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('shows no load error when the query succeeds', () => {
    renderSection('en', null);
    expect(screen.queryByText('We could not load the accounts.')).not.toBeInTheDocument();
  });
});
