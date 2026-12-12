import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { narrowNativeAccounts, type NativeAccountSummary } from '@/lib/native/accounts';

const mockT = vi.fn((key: string, vars?: Record<string, unknown>) =>
  vars === undefined ? key : `${key}|${Object.keys(vars).sort().join(',')}`,
);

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

const resyncState = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
  isError: false,
}));

vi.mock('@/lib/api-native-resync', () => ({
  useNativeResyncMutation: vi.fn(() => resyncState),
}));

import { NativeAccountsSection } from '../native-accounts-section';

const FAR_FUTURE = '2030-06-01T10:00:00.000Z';

function account(overrides: Partial<NativeAccountSummary> = {}): NativeAccountSummary {
  return {
    provider: 'youtube',
    accountId: 'acct-1',
    accountLabel: 'Europa Na Estrada',
    status: 'scheduled',
    publishAt: FAR_FUTURE,
    remoteUrl: null,
    outOfSyncReason: null,
    canResync: false,
    ...overrides,
  };
}

function renderSection(accounts: NativeAccountSummary[], locale: 'pt' | 'en' = 'en') {
  return render(
    <NativeAccountsSection slotId="slot-1" nativeAccounts={accounts} timezone="UTC" locale={locale} />,
  );
}

describe('NativeAccountsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resyncState.isPending = false;
    resyncState.isError = false;
  });

  it('renders nothing when no account is scheduled on a network', () => {
    const { container } = renderSection([]);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('native-accounts-section')).not.toBeInTheDocument();
  });

  it('shows the account label and its scheduled time on the network', () => {
    renderSection([account()]);
    expect(screen.getByText('Europa Na Estrada')).toBeInTheDocument();
    expect(screen.getByText('posts.nativeScheduled|network,time')).toBeInTheDocument();
    expect(mockT).toHaveBeenCalledWith('posts.nativeScheduled', {
      network: 'YouTube',
      time: expect.stringContaining('2030'),
    });
  });

  it('shows a published account and a check line, without any button', () => {
    renderSection([
      account({ status: 'confirmed', publishAt: '2026-12-11T18:05:00.000Z' }),
      account({ accountId: 'acct-2', provider: 'fanvue', status: 'unknown' }),
    ]);
    expect(screen.getByText('posts.nativePublished|network')).toBeInTheDocument();
    expect(screen.getByText('posts.nativeCheck|network')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('shows the reason a scheduled item is out of sync', () => {
    renderSection([account({ status: 'out_of_sync', outOfSyncReason: 'the edit was refused', canResync: true })]);
    expect(mockT).toHaveBeenCalledWith('posts.nativeOutOfSync', {
      network: 'YouTube',
      reason: 'the edit was refused',
    });
  });

  it('names the reason generically when the network gave none', () => {
    renderSection([account({ status: 'out_of_sync', canResync: true })]);
    expect(mockT).toHaveBeenCalledWith('posts.nativeOutOfSync', {
      network: 'YouTube',
      reason: 'posts.nativeOutOfSyncReason',
    });
  });

  it('cancels and schedules again on the network from its own button', async () => {
    renderSection([account({ status: 'out_of_sync', canResync: true, publishAt: FAR_FUTURE })]);
    const button = screen.getByTestId('native-resync-youtube-acct-1');
    expect(button).toHaveTextContent('posts.nativeResync|network');
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(resyncState.mutate).toHaveBeenCalledWith({ provider: 'youtube', accountId: 'acct-1' });
  });

  it('disables the button and says it is working while the resync runs', () => {
    resyncState.isPending = true;
    renderSection([account({ status: 'out_of_sync', canResync: true })]);
    const button = screen.getByTestId('native-resync-youtube-acct-1');
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('posts.nativeResyncPending');
  });

  it('explains a failed resync inline without hiding the button', () => {
    resyncState.isError = true;
    renderSection([account({ status: 'out_of_sync', canResync: true })]);
    const alert = screen.getByTestId('native-resync-error-youtube-acct-1');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('posts.nativeResyncError|network');
    expect(screen.getByTestId('native-resync-youtube-acct-1')).toBeEnabled();
  });

  it('links to the item on the network when the API cannot delete it', () => {
    renderSection([
      account({
        provider: 'facebook',
        accountId: 'page-1',
        status: 'out_of_sync',
        canResync: false,
        remoteUrl: 'https://facebook.com/page-1/posts/1',
      }),
    ]);
    const link = screen.getByTestId('native-open-facebook-page-1');
    expect(link).toHaveAttribute('href', 'https://facebook.com/page-1/posts/1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveTextContent('posts.nativeOpen|network');
    expect(screen.queryByTestId('native-resync-facebook-page-1')).not.toBeInTheDocument();
  });

  it('offers only the open link after the network refused to cancel the item', () => {
    const [refused] = narrowNativeAccounts([
      {
        ...account({ provider: 'facebook', accountId: 'page-1', status: 'out_of_sync', remoteUrl: 'https://www.facebook.com/1_2' }),
        canResync: false,
      },
    ]);
    if (refused === undefined) throw new Error('the account was dropped');
    renderSection([refused]);

    expect(screen.getByTestId('native-open-facebook-page-1')).toHaveTextContent('posts.nativeOpen|network');
    expect(screen.queryByTestId('native-resync-facebook-page-1')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('offers only the resync button while a delete is still possible', () => {
    const [refused] = narrowNativeAccounts([
      {
        ...account({ status: 'out_of_sync', remoteUrl: 'https://youtu.be/vid-1' }),
        canResync: true,
      },
    ]);
    if (refused === undefined) throw new Error('the account was dropped');
    renderSection([refused]);

    expect(screen.getByTestId('native-resync-youtube-acct-1')).toHaveTextContent('posts.nativeResync|network');
    expect(screen.queryByTestId('native-open-youtube-acct-1')).not.toBeInTheDocument();
  });

  it('offers no action when the network gave no link to edit', () => {
    renderSection([account({ status: 'out_of_sync', canResync: false, remoteUrl: null })]);
    expect(screen.queryByTestId('native-open-youtube-acct-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('native-resync-youtube-acct-1')).not.toBeInTheDocument();
  });

  it('locks the buttons of a post about to publish on the network', () => {
    const publishAt = new Date(Date.now() + 60_000).toISOString();
    renderSection([account({ status: 'out_of_sync', canResync: true, publishAt })]);
    expect(screen.getByTestId('native-locked-youtube-acct-1')).toHaveTextContent('posts.nativeLocked|network');
    expect(screen.queryByTestId('native-resync-youtube-acct-1')).not.toBeInTheDocument();
  });

  it('locks an already-published native item too', () => {
    renderSection([account({ status: 'out_of_sync', canResync: true, publishAt: '2020-01-01T10:00:00.000Z' })]);
    expect(screen.getByTestId('native-locked-youtube-acct-1')).toBeInTheDocument();
  });

  it('keeps a post further than two minutes away editable', () => {
    const publishAt = new Date(Date.now() + 3 * 60_000).toISOString();
    renderSection([account({ status: 'out_of_sync', canResync: true, publishAt })]);
    expect(screen.queryByTestId('native-locked-youtube-acct-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('native-resync-youtube-acct-1')).toBeEnabled();
  });

  it('gives every account its own row and test id', () => {
    renderSection([
      account(),
      account({ provider: 'fanvue', accountId: 'fan-1', status: 'out_of_sync', canResync: true }),
    ]);
    expect(screen.getByTestId('native-account-youtube-acct-1')).toBeInTheDocument();
    expect(screen.getByTestId('native-account-fanvue-fan-1')).toBeInTheDocument();
    expect(screen.getByTestId('native-resync-fanvue-fan-1')).toBeInTheDocument();
  });

  it('formats the publish time in the schedule timezone', () => {
    render(
      <NativeAccountsSection
        slotId="slot-1"
        nativeAccounts={[account({ publishAt: '2030-06-01T22:30:00.000Z' })]}
        timezone="Europe/Lisbon"
        locale="pt"
      />,
    );
    expect(mockT).toHaveBeenCalledWith('posts.nativeScheduled', {
      network: 'YouTube',
      time: new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Europe/Lisbon',
      }).format(new Date('2030-06-01T22:30:00.000Z')),
    });
  });
});
