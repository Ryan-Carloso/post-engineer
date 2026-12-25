import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/i18n/provider', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const dictionary: Record<string, string> = {
    'persona.publishingAccountsLabel': 'Publishing accounts',
    'persona.publishingAccountsHint': 'Hint text.',
    'persona.publishingAccountsLoadError': 'Could not load the publishing accounts.',
    'persona.publishingAccountsSaveError': 'Could not save the publishing accounts.',
    'persona.publishingAccountsNoAccounts': 'No {provider} accounts connected.',
    'persona.connectAccounts': 'Connect accounts',
    'persona.tryAgain': 'Try again',
    'publishing.mustSelectAccount': 'Select at least one account to publish to.',
    'accounts.connectedAccount': 'Connected',
  };
  const t = (key: string, vars?: Record<string, string | number>) => {
    const template = dictionary[key] ?? key;
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = vars[name];
      return value === undefined ? match : String(value);
    });
  };
  const useI18n = () => {
    const [locale, setLocale] = react.useState<'pt' | 'en'>('pt');
    return { locale, setLocale, t };
  };
  function I18nProvider({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  return { useI18n, I18nProvider };
});

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockQueries = vi.hoisted(() => ({
  youtube: { data: null as null | { accounts: unknown[] }, isLoading: false },
  instagram: { data: null as null | { accounts: unknown[] }, isLoading: false },
  bluesky: { data: null as null | { accounts: unknown[] }, isLoading: false },
  linkedin: { data: null as null | { accounts: unknown[] }, isLoading: false },
  threads: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  facebook: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  pinterest: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  threespeak: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  rumble: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  fanvue: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  telegram: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  tumblr: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  ghost: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  wordpress: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  blogger: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  mastodon: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  devto: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
  hashnode: { data: { authenticated: true, accounts: [] as unknown[] }, isLoading: false, error: null as null },
}));

vi.mock('@/lib/api', () => ({
  useYouTubeAccountsQuery: () => mockQueries.youtube,
  useInstagramAccountsQuery: () => mockQueries.instagram,
  useBlueskyAccountsQuery: () => mockQueries.bluesky,
  useLinkedinAccountsQuery: () => mockQueries.linkedin,
  useThreadsAccountsQuery: () => mockQueries.threads,
  useFacebookAccountsQuery: () => mockQueries.facebook,
  useThreespeakAccountsQuery: () => mockQueries.threespeak,
}));

vi.mock('@/lib/pinterest-accounts', () => ({
  usePinterestAccountsQuery: () => mockQueries.pinterest,
}));

vi.mock('@/lib/fanvue-accounts', () => ({
  useFanvueAccountsQuery: () => mockQueries.fanvue,
}));

vi.mock('@/lib/social-accounts-queries', () => ({
  useRumbleAccountsQuery: () => mockQueries.rumble,
  useTelegramAccountsQuery: () => mockQueries.telegram,
  useTumblrAccountsQuery: () => mockQueries.tumblr,
  useGhostAccountsQuery: () => mockQueries.ghost,
  useWordpressAccountsQuery: () => mockQueries.wordpress,
  useBloggerAccountsQuery: () => mockQueries.blogger,
  useDevtoAccountsQuery: () => mockQueries.devto,
  useMastodonAccountsQuery: () => mockQueries.mastodon,
  useHashnodeAccountsQuery: () => mockQueries.hashnode,
}));

vi.mock('@/lib/account-card-telemetry', () => ({
  reportAccountCardDisplay: vi.fn(),
}));

vi.mock('@/lib/session-expiry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session-expiry')>();
  return {
    ...actual,
    notifyIfSessionExpired: vi.fn(),
  };
});

import { PersonaPublishingAccountsSection } from '../persona-publishing-accounts-section';
import { reportAccountCardDisplay } from '@/lib/account-card-telemetry';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { usePersonaStore } from '@/lib/store';

const PERSONA_ID = '11111111-2222-3333-4444-555555555555';
const DEFAULTS_URL = `/api/persona/publishing-accounts?personaId=${PERSONA_ID}`;

const connectedAccounts = {
  youtube: {
    data: {
      accounts: [
        { provider: 'youtube', channelId: 'UC-1', channelName: 'Channel One', email: 'one@x.test', thumbnail: '' },
        { provider: 'youtube', channelId: 'UC-2', channelName: 'Channel Two', email: '', thumbnail: '' },
      ],
    },
    isLoading: false,
  },
  instagram: {
    data: { accounts: [{ provider: 'instagram', igUserId: 'ig-9', username: 'insta.nine', profilePictureUrl: '' }] },
    isLoading: false,
  },
  bluesky: {
    data: { accounts: [{ provider: 'bluesky', did: 'did:plc:abc', handle: 'bsky.test' }] },
    isLoading: false,
  },
  linkedin: { data: { accounts: [] }, isLoading: false },
  threespeak: {
    data: { authenticated: true, accounts: [{ provider: '3speak', recordId: 'r1', providerAccountId: 'alice', accountName: 'Alice', connectedAt: 0, lastUsed: 0 }] },
    isLoading: false,
    error: null,
  },
};

const serverDefaults = {
  success: true,
  defaults: { youtube: ['UC-1'], instagram: [], bluesky: ['did:plc:abc'], linkedin: [], threads: [], '3speak': ['alice'] },
};

function mockFetchOnce(body: unknown, ok = true, status = 200) {
  const fetchMock = vi.fn().mockResolvedValueOnce({
    ok,
    status,
    json: () => Promise.resolve(body),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function setConnectedAccounts() {
  mockQueries.youtube = { ...connectedAccounts.youtube };
  mockQueries.instagram = { ...connectedAccounts.instagram };
  mockQueries.bluesky = { ...connectedAccounts.bluesky };
  mockQueries.linkedin = { ...connectedAccounts.linkedin };
  mockQueries.threads = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.facebook = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.threespeak = { ...connectedAccounts.threespeak };
  mockQueries.pinterest = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.rumble = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.fanvue = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.ghost = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.wordpress = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.blogger = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.devto = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.mastodon = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.hashnode = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
  mockQueries.tumblr = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  setConnectedAccounts();
  usePersonaStore.getState().resetForm();
});

describe('PersonaPublishingAccountsSection', () => {

  it('does not fetch for a non-uuid personaId (placeholder callers stopped 400ing)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<PersonaPublishingAccountsSection personaId="p-1" />);
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'loading.page' })).not.toBeInTheDocument();
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('shows a delayed loading status while the defaults load', async () => {
    mockFetchOnce(new Promise(() => {}));
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(await screen.findByRole('status', { name: 'loading.page' })).toBeInTheDocument();
  });

  it('renders account groups with checkboxes initialized from the GET defaults', async () => {
    mockFetchOnce(serverDefaults);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);

    expect(await screen.findAllByTestId('account-card-select')).toHaveLength(5);
    expect(screen.getByText('Publishing accounts')).toBeInTheDocument();

    const checkboxes = screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(5);
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(false);
    expect(checkboxes[3].checked).toBe(true);
    expect(checkboxes[4].checked).toBe(true);
  });

  it('renders the 3Speak card with the Hive username when no stored name exists, and toggles it', async () => {
    mockQueries.threespeak = { data: { authenticated: true, accounts: [{ provider: '3speak', recordId: 'r2', providerAccountId: 'bob', accountName: null, connectedAt: 0, lastUsed: 0 }] }, isLoading: false, error: null };
    mockFetchOnce({ success: true, defaults: { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], '3speak': [] } });
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    expect(screen.getByText('3Speak')).toBeInTheDocument();
    expect(screen.getByText('bob')).toBeInTheDocument();
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: '3speak',
      shownLabel: 'bob',
      labelOrigin: 'provider_id',
    }));

    const checkboxes = screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(5);
    expect(checkboxes[4].checked).toBe(false);
    fireEvent.click(checkboxes[4]);
    expect(checkboxes[4].checked).toBe(true);
  });

  it('renders no 3Speak card when the 3Speak query has no data', async () => {
    mockQueries.threespeak = { data: undefined, isLoading: false, error: null } as unknown as typeof mockQueries.threespeak;
    mockFetchOnce(serverDefaults);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    const checkboxes = screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(4);
  });

  it('renders no Tumblr card when the Tumblr query data is null', async () => {
    mockQueries.tumblr = { data: null, isLoading: false, error: null } as unknown as typeof mockQueries.tumblr;
    mockFetchOnce(serverDefaults);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    const checkboxes = screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(5);
  });

  it('shows the load error and retries on demand', async () => {
    const fetchMock = mockFetchOnce({ success: false, error: 'boom' }, false, 500);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);

    expect(await screen.findByText('boom')).toBeInTheDocument();
    expect(screen.queryByText('Select at least one account to publish to.')).not.toBeInTheDocument();
    expect(screen.queryByTestId('account-card-select')).not.toBeInTheDocument();

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve(serverDefaults),
    });
    fireEvent.click(screen.getByTestId('publishing-accounts-retry'));
    expect(await screen.findAllByTestId('account-card-select')).toHaveLength(5);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(2, DEFAULTS_URL);
  });

  it('falls back to the generic message when the server error has no detail', async () => {
    mockFetchOnce({ success: false }, false, 500);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    expect(await screen.findByText('Could not load the publishing accounts.')).toBeInTheDocument();
  });

  it('shows the localized load error instead of a JSON parse error for a non-JSON failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: () => Promise.reject(new SyntaxError('Unexpected token <')),
    }));
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    expect(await screen.findByText('Could not load the publishing accounts.')).toBeInTheDocument();
    expect(screen.queryByText(/Unexpected token/)).not.toBeInTheDocument();
  });

  it('notifies the session-expiry handler when the defaults GET answers 401', async () => {
    const notify = vi.mocked(notifyIfSessionExpired);
    notify.mockClear();
    mockFetchOnce({ success: false }, false, 401);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    expect(await screen.findByText('Could not load the publishing accounts.')).toBeInTheDocument();
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  });

  it('loads the stored binding into the persona store for the single save', async () => {
    mockFetchOnce(serverDefaults);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await waitFor(() => {
      expect(usePersonaStore.getState().publishingAccounts).toEqual(
        expect.objectContaining({ youtube: ['UC-1'], bluesky: ['did:plc:abc'], '3speak': ['alice'] }),
      );
    });
    expect(screen.queryByTestId('publishing-accounts-save')).not.toBeInTheDocument();
  });

  it('marks the draft unloaded while the stored binding loads', async () => {
    mockFetchOnce(new Promise(() => {}));
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    expect(await screen.findByRole('status', { name: 'loading.page' })).toBeInTheDocument();
    await waitFor(() => {
      expect(usePersonaStore.getState().publishingAccountsLoaded).toBe(false);
    });
  });

  it('marks the draft loaded once the stored binding lands', async () => {
    usePersonaStore.getState().setPublishingAccountsLoaded(false);
    mockFetchOnce(serverDefaults);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');
    expect(usePersonaStore.getState().publishingAccountsLoaded).toBe(true);
  });

  it('drops a stored id whose account is no longer connected', async () => {
    mockFetchOnce({
      success: true,
      defaults: { youtube: ['UC-1', 'UC-gone'], instagram: [], bluesky: ['did:plc:abc'], linkedin: [], threads: [] },
    });
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await waitFor(() => {
      expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual(['UC-1']);
    });
    expect(usePersonaStore.getState().loadedPublishingAccounts).toEqual(
      expect.objectContaining({ youtube: ['UC-1', 'UC-gone'] }),
    );
  });

  it('ignores a late binding response for a previous persona', async () => {
    let resolveFirst!: (body: unknown) => void;
    const firstBody = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve({ ok: true, status: 200, json: () => firstBody }))
      .mockImplementationOnce(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              success: true,
              defaults: { youtube: ['UC-2'], instagram: [], bluesky: [], linkedin: [], threads: [] },
            }),
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const { rerender } = render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    rerender(<PersonaPublishingAccountsSection personaId="22222222-3333-4444-5555-666666666666" />);
    await waitFor(() => {
      expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual(['UC-2']);
    });
    resolveFirst({
      success: true,
      defaults: { youtube: ['UC-1'], instagram: [], bluesky: [], linkedin: [], threads: [] },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual(['UC-2']);
    expect(usePersonaStore.getState().loadedPublishingAccounts).toEqual(
      expect.objectContaining({ youtube: ['UC-2'] }),
    );
  });

  it('leaves the draft untouched and marks it loaded for a non-uuid personaId', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    usePersonaStore.getState().setPublishingAccountsLoaded(false);
    usePersonaStore
      .getState()
      .setPublishingAccounts({ ...usePersonaStore.getState().publishingAccounts, youtube: ['UC-2'] });
    render(<PersonaPublishingAccountsSection personaId="p-1" />);
    await waitFor(() => {
      expect(usePersonaStore.getState().publishingAccountsLoaded).toBe(true);
    });
    expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual(['UC-2']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the draft unloaded after a failed defaults load', async () => {
    mockFetchOnce({ success: false, error: 'boom' }, false, 500);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    expect(await screen.findByText('boom')).toBeInTheDocument();
    expect(usePersonaStore.getState().publishingAccountsLoaded).toBe(false);
  });

  it('toggling a checkbox updates the persona store draft and never PUTs', async () => {
    const fetchMock = mockFetchOnce(serverDefaults);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual(['UC-1']);
    expect(usePersonaStore.getState().publishingAccounts['3speak']).toEqual(['alice']);

    const checkboxes = () => screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes()[1].checked).toBe(false);
    fireEvent.click(checkboxes()[1]);
    expect(checkboxes()[1].checked).toBe(true);
    expect(checkboxes()[0].checked).toBe(true);
    fireEvent.click(checkboxes()[0]);
    expect(checkboxes()[0].checked).toBe(false);
    expect(checkboxes()[2].checked).toBe(false);
    fireEvent.click(checkboxes()[2]);
    expect(checkboxes()[2].checked).toBe(true);
    expect(checkboxes()[3].checked).toBe(true);
    fireEvent.click(checkboxes()[3]);
    expect(checkboxes()[3].checked).toBe(false);
    expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual(['UC-2']);
    expect(usePersonaStore.getState().publishingAccounts.instagram).toEqual(['ig-9']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(DEFAULTS_URL);
  });

  it('shows a per-provider "none connected" hint with a link to /accounts', async () => {
    mockFetchOnce(serverDefaults);
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    expect(screen.getByText('No LinkedIn accounts connected.')).toBeInTheDocument();
    expect(screen.getByText('No Threads accounts connected.')).toBeInTheDocument();
    expect(screen.getByText('No Facebook accounts connected.')).toBeInTheDocument();
    expect(screen.getByText('No Rumble accounts connected.')).toBeInTheDocument();
    for (const link of screen.getAllByRole('link', { name: 'Connect accounts' })) {
      expect(link).toHaveAttribute('href', '/accounts');
    }
  });

  it('refetches the defaults when the personaId changes', async () => {
    const fetchMock = mockFetchOnce(serverDefaults);
    const { rerender } = render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ success: true, defaults: { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [] } }),
    });
    rerender(<PersonaPublishingAccountsSection personaId="22222222-3333-4444-5555-666666666666" />);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/persona/publishing-accounts?personaId=22222222-3333-4444-5555-666666666666');
    });
  });

  it('renders and toggles linkedin accounts', async () => {
    mockFetchOnce({ success: true, defaults: { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [] } });
    mockQueries.linkedin = {
      data: {
        accounts: [
          { provider: 'linkedin', providerAccountId: 'li-1', accountName: 'Li One', accountMetadata: { name: 'Li Display' } },
          { provider: 'linkedin', providerAccountId: 'li-2' },
        ],
      },
      isLoading: false,
    };
    mockQueries.threads = {
      data: {
        authenticated: true,
        accounts: [
          { provider: 'threads', providerAccountId: 'th-1', accountName: 'Thread Name' },
          { provider: 'threads', providerAccountId: 'th-2' },
        ],
      },
      isLoading: false,
      error: null,
    };
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    const checkboxes = () => screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes()).toHaveLength(9);
    expect(checkboxes()[4].checked).toBe(false);
    fireEvent.click(checkboxes()[4]);
    expect(checkboxes()[4].checked).toBe(true);
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'linkedin',
      shownLabel: 'Li One',
      storedDisplayName: 'Li Display',
      labelOrigin: 'stored',
    }));
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'linkedin',
      shownLabel: 'li-2',
      labelOrigin: 'provider_id',
    }));
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'threads',
      shownLabel: 'Thread Name',
      labelOrigin: 'stored',
    }));
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'threads',
      shownLabel: 'th-2',
      labelOrigin: 'provider_id',
    }));
  });

  it('renders facebook pages, preselects saved ones and toggles the selection in the store', async () => {
    mockFetchOnce({
      success: true,
      defaults: { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: ['fb-1'] },
    });
    mockQueries.youtube = { data: { accounts: [] }, isLoading: false };
    mockQueries.instagram = { data: { accounts: [] }, isLoading: false };
    mockQueries.bluesky = { data: { accounts: [] }, isLoading: false };
    mockQueries.threespeak = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
    mockQueries.facebook = {
      data: {
        authenticated: true,
        accounts: [
          { provider: 'facebook', providerAccountId: 'fb-1', accountName: 'My Page' },
          { provider: 'facebook', providerAccountId: 'fb-2' },
        ],
      },
      isLoading: false,
      error: null,
    };
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    const checkboxes = () => screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes()).toHaveLength(2);
    expect(checkboxes()[0].checked).toBe(true);
    expect(checkboxes()[1].checked).toBe(false);
    expect(screen.getByText('My Page')).toBeInTheDocument();
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'facebook',
      shownLabel: 'fb-2',
      labelOrigin: 'provider_id',
    }));

    fireEvent.click(checkboxes()[1]);
    expect(usePersonaStore.getState().publishingAccounts.facebook).toEqual(['fb-1', 'fb-2']);
  });

  it('renders pinterest accounts, preselects saved ones and toggles the selection in the store', async () => {
    mockFetchOnce({
      success: true,
      defaults: { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [], pinterest: ['pin-1'] },
    });
    mockQueries.youtube = { data: { accounts: [] }, isLoading: false };
    mockQueries.instagram = { data: { accounts: [] }, isLoading: false };
    mockQueries.bluesky = { data: { accounts: [] }, isLoading: false };
    mockQueries.facebook = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
    mockQueries.threespeak = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
    mockQueries.pinterest = {
      data: {
        authenticated: true,
        accounts: [
          { provider: 'pinterest', providerAccountId: 'pin-1', accountName: 'Maker' },
          { provider: 'pinterest', providerAccountId: 'pin-2' },
        ],
      },
      isLoading: false,
      error: null,
    };
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    const checkboxes = () => screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes()).toHaveLength(2);
    expect(checkboxes()[0].checked).toBe(true);
    expect(checkboxes()[1].checked).toBe(false);
    expect(screen.getByText('Maker')).toBeInTheDocument();
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'pinterest',
      shownLabel: 'pin-2',
      labelOrigin: 'provider_id',
    }));

    fireEvent.click(checkboxes()[1]);
    expect(usePersonaStore.getState().publishingAccounts.pinterest).toEqual(['pin-1', 'pin-2']);
  });

  it('renders fanvue accounts, preselects saved ones and toggles the selection in the store', async () => {
    mockFetchOnce({
      success: true,
      defaults: { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [], pinterest: [], fanvue: ['fv-1'] },
    });
    mockQueries.youtube = { data: { accounts: [] }, isLoading: false };
    mockQueries.instagram = { data: { accounts: [] }, isLoading: false };
    mockQueries.bluesky = { data: { accounts: [] }, isLoading: false };
    mockQueries.facebook = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
    mockQueries.threespeak = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
    mockQueries.pinterest = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
    mockQueries.fanvue = {
      data: {
        authenticated: true,
        accounts: [
          { provider: 'fanvue', providerAccountId: 'fv-1', accountName: 'Maker' },
          { provider: 'fanvue', providerAccountId: 'fv-2' },
        ],
      },
      isLoading: false,
      error: null,
    };
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    const checkboxes = () => screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes()).toHaveLength(2);
    expect(checkboxes()[0].checked).toBe(true);
    expect(checkboxes()[1].checked).toBe(false);
    expect(screen.getByText('Maker')).toBeInTheDocument();
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'fanvue',
      shownLabel: 'fv-2',
      labelOrigin: 'provider_id',
    }));

    fireEvent.click(checkboxes()[1]);
    expect(usePersonaStore.getState().publishingAccounts.fanvue).toEqual(['fv-1', 'fv-2']);
  });

  it('renders rumble channels, preselects saved ones and toggles the selection in the store', async () => {
    mockFetchOnce({
      success: true,
      defaults: { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [], rumble: ['chan-1'] },
    });
    mockQueries.youtube = { data: { accounts: [] }, isLoading: false };
    mockQueries.instagram = { data: { accounts: [] }, isLoading: false };
    mockQueries.bluesky = { data: { accounts: [] }, isLoading: false };
    mockQueries.threespeak = { data: { authenticated: true, accounts: [] }, isLoading: false, error: null };
    mockQueries.rumble = {
      data: {
        authenticated: true,
        accounts: [
          { provider: 'rumble', providerAccountId: 'chan-1', accountName: 'My Channel' },
          { provider: 'rumble', providerAccountId: 'chan-2' },
        ],
      },
      isLoading: false,
      error: null,
    };
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');

    const checkboxes = () => screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes()).toHaveLength(2);
    expect(checkboxes()[0].checked).toBe(true);
    expect(checkboxes()[1].checked).toBe(false);
    expect(screen.getByText('My Channel')).toBeInTheDocument();
    expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'rumble',
      shownLabel: 'chan-2',
      labelOrigin: 'provider_id',
    }));

    fireEvent.click(checkboxes()[1]);
    expect(usePersonaStore.getState().publishingAccounts.rumble).toEqual(['chan-1', 'chan-2']);
  });

  it('ignores non-string ids in the server defaults', async () => {
    mockFetchOnce({
      success: true,
      defaults: { youtube: ['UC-1', 42, null], instagram: [], bluesky: [], linkedin: [], threads: [] },
    });
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    await screen.findAllByTestId('account-card-select');
    const checkboxes = screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(false);
  });
});

describe('PersonaPublishingAccountsSection — draft mode (issue #572)', () => {
  it('renders the picker without fetching when there is no personaId', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<PersonaPublishingAccountsSection />);

    expect(screen.getByText('Publishing accounts')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'loading.page' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('publishing-accounts-save')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('account-card-select')).toHaveLength(5);
  });

  it('marks the draft loaded in draft mode without fetching', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    usePersonaStore.getState().setPublishingAccountsLoaded(false);
    render(<PersonaPublishingAccountsSection />);
    expect(usePersonaStore.getState().publishingAccountsLoaded).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('toggling a card writes the binding to the persona store', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(<PersonaPublishingAccountsSection />);

    const checkboxes = screen.getAllByTestId('account-card-select') as HTMLInputElement[];
    expect(checkboxes[0].checked).toBe(false);
    fireEvent.click(checkboxes[0]);
    expect(checkboxes[0].checked).toBe(true);
    expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual(['UC-1']);
    fireEvent.click(checkboxes[0]);
    expect(checkboxes[0].checked).toBe(false);
    expect(usePersonaStore.getState().publishingAccounts.youtube).toEqual([]);
  });

  it('shows the must-select error after a failed create submit', () => {
    vi.stubGlobal('fetch', vi.fn());
    usePersonaStore.getState().setResult({
      success: false,
      error: 'Select at least one account to publish to.',
      code: 'PERSONA_ACCOUNT_REQUIRED',
    });
    render(<PersonaPublishingAccountsSection />);

    expect(screen.getByText('Select at least one account to publish to.')).toBeInTheDocument();
  });

  it('shows the must-select error in edit mode when the last bound account is untoggled', async () => {
    mockFetchOnce({
      success: true,
      defaults: { youtube: ['UC-1'], instagram: [], bluesky: [], linkedin: [], threads: [] },
    });
    render(<PersonaPublishingAccountsSection personaId={PERSONA_ID} />);
    const checkboxes = await screen.findAllByTestId('account-card-select') as HTMLInputElement[];
    expect(screen.queryByText('Select at least one account to publish to.')).not.toBeInTheDocument();

    fireEvent.click(checkboxes[0]);
    expect(screen.getByText('Select at least one account to publish to.')).toBeInTheDocument();
    expect(screen.queryByTestId('publishing-accounts-save')).not.toBeInTheDocument();
  });
});

describe('PersonaPublishingAccountsSection load failure flag', () => {
  it('flags the failed load in the store and clears it after a retry', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false }), { status: 500 }),
    ).mockResolvedValue(new Response(JSON.stringify({ success: true, defaults: {} }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PersonaPublishingAccountsSection personaId="11111111-1111-4111-8111-111111111111" />);
    await waitFor(() => expect(usePersonaStore.getState().publishingAccountsFailed).toBe(true));
    fireEvent.click(screen.getByTestId('publishing-accounts-retry'));
    await waitFor(() => expect(usePersonaStore.getState().publishingAccountsFailed).toBe(false));
    vi.unstubAllGlobals();
  });
});
