import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/provider';
import SocialAccountsSection from '@/components/ui/social-accounts-section';

function renderSection(overrides: Partial<React.ComponentProps<typeof SocialAccountsSection>> = {}): void {
  render(
    <I18nProvider>
      <SocialAccountsSection
        icon={<span data-testid="network-icon" />}
        label="YouTube"
        description="Publish videos"
        count={2}
        accounts={[<div key="account">Channel Alpha</div>]}
        isLoading={false}
        loadError={null}
        connectLabel="+ Connect another account"
        connectError={null}
        connectDisabled={false}
        loadingLabel="Loading accounts"
        retryLabel="Try again"
        onConnect={vi.fn()}
        onRetry={vi.fn()}
        {...overrides}
      />
    </I18nProvider>,
  );
}

describe('SocialAccountsSection', () => {


  it('renders a delayed loading status and a recoverable error state', () => {
    vi.useFakeTimers();
    renderSection({ isLoading: true });
    expect(screen.queryByRole('status')).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('status', { name: 'Loading accounts' })).toBeInTheDocument();
    vi.useRealTimers();

    const onRetry = vi.fn();
    renderSection({ loadError: 'Could not load accounts', onRetry });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });




  it('turns a network without accounts into one connect tile', () => {
    renderSection();
    expect(screen.getByText('Channel Alpha')).toBeInTheDocument();
    expect(screen.queryByText('Publish videos')).not.toBeInTheDocument();

    const onConnect = vi.fn();
    renderSection({ label: 'Bluesky', connectLabel: 'Connect Bluesky', description: 'Publish posts', count: 0, accounts: [], onConnect });
    const tile = screen.getByRole('button', { name: 'Connect Bluesky' });
    expect(tile).toHaveTextContent('Bluesky');
    expect(tile).toHaveAccessibleDescription(/Publish posts/);
    fireEvent.click(tile);
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it('disables the connect button without a spinner when the network is not configured', () => {
    const onConnect = vi.fn();
    renderSection({
      connectLabel: 'Connect an account',
      unavailableMessage: 'Not configured on this server',
      onConnect,
    });
    const button = screen.getByRole('button', { name: 'Connect an account' });
    expect(button).toBeDisabled();
    expect(screen.getByTestId('provider-not-configured')).toHaveTextContent('Not configured on this server');
    fireEvent.click(button);
    expect(onConnect).not.toHaveBeenCalled();
  });
});
