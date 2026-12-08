import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) => {
      const dict: Record<string, string> = {
        'onboarding.stepOf': 'Step {step} of 4',
        'onboarding.reopen': 'Getting started',
        'onboarding.step1Title': 'Welcome to Post Engineer',
        'onboarding.step1Body':
          'Post Engineer publishes your videos and images to your social accounts. You can post yourself, or let an AI assistant do it for you.',
        'onboarding.step1Continue': 'Get started',
        'onboarding.continue': 'Continue',
        'onboarding.back': 'Back',
        'onboarding.step2Title': 'Where do you want to publish?',
        'onboarding.step2Body': "Pick a network. We open its sign-in page, you approve, and it's connected.",
        'onboarding.step2MoreSection': 'More networks',
        'onboarding.step2OAuthHint': 'Connect in one tap',
        'onboarding.step2KeyHint': 'Connect with a key',
        'onboarding.step2AskHint': 'Ask us to enable',
        'onboarding.step2MetaNotice': 'Instagram, Threads and Facebook need manual approval for now.',
        'onboarding.step2MetaLink': 'Ask on WhatsApp',
        'onboarding.step2Loading': 'Loading your accounts…',
        'onboarding.step2MissingFields': 'Fill in both boxes, then tap Connect.',
        'onboarding.connected': 'Connected',
        'onboarding.backToProviders': 'Back to providers',
        'onboarding.skip': "I'll connect later",
        'accounts.connectFirst': 'Connect an account',
        'accounts.connectAnother': '+ Connect another account',
        'accounts.loadError': 'We could not load the accounts.',
        'accounts.youtubeDescription': 'Publish videos and Shorts, and manage your channels.',
        'accounts.instagramDescription': 'Publish reels, stories, and posts automatically.',
        'accounts.blueskyDescription': 'Publish text posts, links, and videos.',
        'accounts.linkedinDescription': 'Publish videos to your profile and managed pages.',
        'accounts.threadsDescription': 'Publish videos to your Threads profile.',
        'accounts.facebookDescription': 'Publish videos to the Facebook Pages you manage.',
        'accounts.pinterestDescription': 'Publish video Pins to your Pinterest boards.',
        'accounts.fanvueDescription': 'Publish videos to your Fanvue account.',
        'accounts.threespeakDescription': 'Publish videos to the Hive blockchain and earn HIVE rewards.',
        'accounts.rumbleDescription': 'Publish videos to your Rumble channel with a manually issued access token.',
        'accounts.blueskyConnectTitle': 'Connect your Bluesky account',
        'accounts.blueskyConnectHint':
          'Create an app password under Settings → Privacy → App passwords and paste it below to publish videos.',
        'accounts.blueskyHandleLabel': 'Handle (e.g. you.bsky.social)',
        'accounts.blueskyPasswordLabel': 'App password',
        'accounts.blueskyConnect': 'Connect with Bluesky',
        'accounts.blueskyConnectError': 'Could not connect: check the handle and the app password.',
        'accounts.blueskySecurityHint':
          'The app password works like your password — you can revoke it anytime in Bluesky settings.',
        'accounts.tryAgain': 'Try again',
        'accounts.threespeakConnectTitle': 'Connect your 3Speak account',
        'accounts.threespeakConnectHint':
          'Enter your Hive username and posting key. The posting key only authorizes posts — it cannot move funds or change your account keys.',
        'accounts.threespeakHandleLabel': 'Hive username (e.g. alice)',
        'accounts.threespeakPasswordLabel': 'Hive posting key',
        'accounts.threespeakConnect': 'Connect with 3Speak',
        'accounts.threespeakConnectError': 'Could not connect: check the username and the posting key.',
        'accounts.threespeakCredentialRejected': '3Speak rejected this username or posting key — check both and try again.',
        'accounts.threespeakSecurityHint':
          'Your posting key is stored encrypted. Never paste your owner, active, or master password — only the posting key.',
        'accounts.rumbleConnectTitle': 'Connect Rumble',
        'accounts.rumbleConnectHint':
          'Rumble has no OAuth: request the 40-character access token by emailing bd@rumble.com, then paste it here with your channel ID. The token is stored encrypted and never shown again.',
        'accounts.rumbleChannelLabel': 'Channel ID',
        'accounts.rumbleTokenLabel': 'Access token',
        'accounts.rumbleConnect': 'Connect Rumble',
        'accounts.rumbleSecurityHint':
          'The access token is like a password for your Rumble account: anyone with it can upload as you. Keep it private — if it leaks, email Rumble to revoke it.',
        'accounts.rumbleConnectError': 'Could not connect Rumble. Check the channel ID and the 40-character access token.',
        'accounts.telegramErrorIsGroup': 'That chat is a group, not a channel. Pick Group above and try again.',
        'onboarding.step3Title': 'Your AI assistant (optional)',
        'onboarding.step3Body':
          'Want an assistant to write and publish for you? Set it up here. You can skip this and post yourself.',
        'onboarding.step3Step1': 'Create a key.',
        'onboarding.step3Step2': 'Give the setup guide to your assistant.',
        'onboarding.step3Step3': 'Tell it what to post and when.',
        'onboarding.step3SetupLink': 'Open the setup guide',
        'onboarding.step3KeyReady': 'Your assistant is set up.',
        'onboarding.step4Title': 'All set',
        'onboarding.step4Body': 'Questions? Message us on WhatsApp or Discord. Enjoying Post Engineer? Leave a star on GitHub.',
        'onboarding.step4MissingTitle': 'One last step',
        'onboarding.step4MissingBody': "You haven't connected an account yet. Without one, there's nowhere to publish.",
        'onboarding.step4ConnectAccount': 'Connect an account',
        'onboarding.step4UnknownTitle': "We couldn't check your account",
        'onboarding.step4UnknownBody':
          "We couldn't load your accounts just now. Try again, or start publishing and check the calendar.",
        'onboarding.step4AccountReady': 'Connected: {providers}',
        'onboarding.step4AssistantReady': 'AI assistant connected',
        'onboarding.step4AssistantLater': 'AI assistant (optional)',
        'onboarding.step4AssistantSetup': 'Set it up',
        'onboarding.startPublishing': 'Start publishing',
        'pricing.whatsappHelp': 'Hi, I need help with Post Engineer.',
        'access.communityQuestions': 'Questions? Talk to us',
        'access.communityWhatsapp': 'WhatsApp',
        'access.communityDiscord': 'Discord',
        'access.communityStar': 'Star on GitHub',
      };
      let out = dict[key] ?? key;
      if (vars) {
        for (const [name, value] of Object.entries(vars)) out = out.split(`{${name}}`).join(String(value));
      }
      return out;
    },
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

const { mockGetUser, mockUpdateUser } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockUpdateUser: vi.fn(),
}));
vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({ auth: { getUser: mockGetUser, updateUser: mockUpdateUser } }),
}));

function accountMetadata(metadata: Record<string, unknown>) {
  mockGetUser.mockResolvedValue({ data: { user: { user_metadata: metadata } }, error: null });
  mockUpdateUser.mockResolvedValue({ error: null });
}

function openAtStep(step: number) {
  window.localStorage.setItem(ONBOARDING_WIZARD_SEEN_KEY, '1');
  useOnboardingWizardStore.setState({ isOpen: true, step });
}

vi.mock('@/lib/session-expiry', () => ({
  notifyIfSessionExpired: vi.fn(),
}));

import { OnboardingWizard, OnboardingWizardButton } from '../onboarding-wizard';
import {
  useOnboardingWizardStore,
} from '@/lib/onboarding-wizard';
import { ONBOARDING_WIZARD_SEEN_KEY, ONBOARDING_WIZARD_SEEN_METADATA_KEY } from '@/lib/onboarding-wizard-keys';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

const PROVIDERS = ['YouTube', 'Instagram', 'Bluesky', 'LinkedIn', 'Threads', 'Facebook', 'Pinterest', 'Fanvue', '3Speak', 'Rumble'];

const YOUTUBE_ACCOUNT = {
  provider: 'youtube',
  recordId: 'rec-youtube-1',
  channelId: 'UC-1',
  channelName: 'My Channel',
  email: '',
  connectedAt: 1,
  lastUsed: 1,
} as const;

function renderWizard({
  accounts = [],
  keys = [],
}: {
  accounts?: Array<Record<string, unknown>>;
  keys?: Array<Record<string, unknown>>;
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/api-keys') {
        return { ok: true, json: async () => ({ success: true, keys }) } as Response;
      }
      return { ok: true, json: async () => ({ authenticated: true, accounts }) } as Response;
    }),
  );
  return render(
    <QueryClientProvider client={client}>
      <OnboardingWizard />
    </QueryClientProvider>,
  );
}

describe('OnboardingWizard first visit', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useOnboardingWizardStore.setState({ isOpen: false, step: 1 });
    mockGetUser.mockReset();
    mockUpdateUser.mockReset();
    accountMetadata({ name: 'A' });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('opens on the first visit at step 1', async () => {
    renderWizard();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Welcome to Post Engineer')).toBeInTheDocument();
    expect(within(dialog).getByText('Step 1 of 4')).toBeInTheDocument();
  });

  it('stays closed once the visit was seen', () => {
    window.localStorage.setItem(ONBOARDING_WIZARD_SEEN_KEY, '1');
    renderWizard();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('marks this browser and the account seen as it opens', async () => {
    renderWizard();
    await screen.findByRole('dialog');
    await waitFor(() => {
      expect(mockUpdateUser).toHaveBeenCalledWith({ data: { [ONBOARDING_WIZARD_SEEN_METADATA_KEY]: true } });
    });
    expect(window.localStorage.getItem(ONBOARDING_WIZARD_SEEN_KEY)).toBe('1');
  });

  it('stays closed on a new browser once the account saw it', async () => {
    accountMetadata({ [ONBOARDING_WIZARD_SEEN_METADATA_KEY]: true });
    renderWizard();
    await waitFor(() => {
      expect(window.localStorage.getItem(ONBOARDING_WIZARD_SEEN_KEY)).toBe('1');
    });
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('stays closed when the account read fails', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: new Error('network') });
    renderWizard();
    await waitFor(() => {
      expect(mockGetUser).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('walks all four steps and finishes when an account is connected', async () => {
    const user = userEvent.setup();
    renderWizard({ accounts: [YOUTUBE_ACCOUNT as unknown as Record<string, unknown>] });
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Get started' }));
    expect(within(dialog).getByText('Where do you want to publish?')).toBeInTheDocument();
    await user.click(await within(dialog).findByRole('button', { name: 'Continue' }));

    expect(within(dialog).getByText('Your AI assistant (optional)')).toBeInTheDocument();
    expect(within(dialog).getByText('Create a key.')).toBeInTheDocument();
    expect(within(dialog).getByText('Give the setup guide to your assistant.')).toBeInTheDocument();
    expect(within(dialog).getByText('Tell it what to post and when.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(within(dialog).getByText('All set')).toBeInTheDocument();
    expect(within(dialog).getByText('Connected: YouTube')).toBeInTheDocument();
    expect(within(dialog).getByText('Questions? Message us on WhatsApp or Discord. Enjoying Post Engineer? Leave a star on GitHub.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Start publishing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(window.localStorage.getItem(ONBOARDING_WIZARD_SEEN_KEY)).toBe('1');
  });

  it('never claims all set when no account is connected, and loops back to connect one', async () => {
    const user = userEvent.setup();
    renderWizard();
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Get started' }));
    await user.click(within(dialog).getByRole('button', { name: "I'll connect later" }));
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));

    expect(within(dialog).getByText('One last step')).toBeInTheDocument();
    expect(within(dialog).queryByText('All set')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Start publishing' })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Connect an account' }));
    expect(within(dialog).getByText('Where do you want to publish?')).toBeInTheDocument();
  });

  it('closes with Escape', async () => {
    const user = userEvent.setup();
    renderWizard();
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(window.localStorage.getItem(ONBOARDING_WIZARD_SEEN_KEY)).toBe('1');
  });
});

const BLUESKY_ACCOUNT = {
  provider: 'bluesky',
  recordId: 'rec-bluesky-1',
  did: 'did:plc:alice',
  handle: 'alice.bsky.social',
  displayName: 'Alice',
  connectedAt: 1,
  lastUsed: 1,
} as const;

const YOUTUBE_ERROR_ACCOUNT = {
  ...YOUTUBE_ACCOUNT,
  status: 'error',
} as const;

const TELEGRAM_ACCOUNT = {
  provider: 'telegram',
  recordId: 'rec-telegram-1',
  providerAccountId: '-1001',
  accountName: 'News',
  chatType: 'group',
  connectedAt: 1,
  lastUsed: 1,
} as const;

const RUMBLE_ACCOUNT = {
  provider: 'rumble',
  recordId: 'rec-rumble-1',
  channelId: 'ch-1',
  channelName: 'Rumble Channel',
  connectedAt: 1,
  lastUsed: 1,
} as const;

let accountResponseQueue: Array<Array<Record<string, unknown>>> = [];
let accountFetchFails = false;
let connectResponse: { ok: boolean; status?: number; body: unknown } = { ok: true, body: { success: true } };
const fetchMock = vi.fn();
const popup = { closed: false, close: vi.fn() };

function installStep2Mocks() {
  accountResponseQueue = [[], []];
  accountFetchFails = false;
  connectResponse = { ok: true, body: { success: true } };
  fetchMock.mockReset();
  popup.close.mockClear();
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/account') {
      if (accountFetchFails) {
        return { ok: false, status: 500, json: async () => ({}) } as Response;
      }
      const accounts = accountResponseQueue.shift() ?? [];
      return { ok: true, json: async () => ({ authenticated: true, accounts }) } as Response;
    }
    if (url === '/api/google-oauth/start') {
      return { ok: true, json: async () => ({ success: true, auth_url: 'https://accounts.google.com/o/oauth2/auth' }) } as Response;
    }
    if (url === '/api/api-keys') {
      return { ok: true, json: async () => ({ success: true, keys: [] }) } as Response;
    }
    if (url === '/api/bluesky-connect' || url === '/api/threespeak-connect' || url === '/api/rumble-connect' || url === '/api/telegram-connect') {
      return {
        ok: connectResponse.ok,
        status: connectResponse.status ?? (connectResponse.ok ? 200 : 400),
        json: async () => connectResponse.body,
      } as Response;
    }
    throw new Error(`unexpected fetch in wizard test: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
}

function renderWizardWithClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OnboardingWizard />
    </QueryClientProvider>,
  );
}

async function openStep2List() {
  renderWizardWithClient();
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Where do you want to publish?')).toBeInTheDocument();
  return dialog;
}

function dispatchOAuthMessage(type: string, error?: string) {
  window.dispatchEvent(
    new MessageEvent('message', { data: { type, error }, origin: window.location.origin }),
  );
}

describe('OnboardingWizard step 2', () => {
  beforeEach(() => {
    window.localStorage.clear();
    openAtStep(2);
    installStep2Mocks();
    vi.mocked(notifyIfSessionExpired).mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lists every provider as a row button with a brand icon, not a link', async () => {
    const dialog = await openStep2List();
    for (const provider of PROVIDERS) {
      const row = screen.getByTestId(`onboarding-provider-${provider.toLowerCase()}`);
      expect(row.tagName).toBe('BUTTON');
      expect(row).toHaveTextContent(provider);
      expect(within(row).getByRole('img')).toBeInTheDocument();
    }
    expect(within(dialog).getByRole('link', { name: 'Ask on WhatsApp' })).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/'),
    );
    expect(screen.queryByText('Connect account')).not.toBeInTheDocument();
  });

  it('shows the Meta manual-approval notice before those networks', async () => {
    await openStep2List();
    expect(screen.getByText('Instagram, Threads and Facebook need manual approval for now.')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-provider-instagram')).toHaveTextContent('Ask us to enable');
  });

  it('offers only "I\'ll connect later" until an account is connected', async () => {
    await openStep2List();
    expect(screen.getByRole('button', { name: "I'll connect later" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('offers Continue when an account is already connected', async () => {
    accountResponseQueue = [[YOUTUBE_ACCOUNT as unknown as Record<string, unknown>], []];
    await openStep2List();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    });
  });

  it('shows the one-tap hint for OAuth providers and the key hint for key providers', async () => {
    await openStep2List();
    expect(within(screen.getByTestId('onboarding-provider-youtube')).getByText('Connect in one tap')).toBeInTheDocument();
    expect(within(screen.getByTestId('onboarding-provider-bluesky')).getByText('Connect with a key')).toBeInTheDocument();
    expect(within(screen.getByTestId('onboarding-provider-3speak')).getByText('Connect with a key')).toBeInTheDocument();
  });

  it('shows a Connected badge only for providers with a linked account', async () => {
    accountResponseQueue = [[YOUTUBE_ACCOUNT as unknown as Record<string, unknown>], []];
    const dialog = await openStep2List();
    await waitFor(() => {
      expect(within(screen.getByTestId('onboarding-provider-youtube')).getByText('Connected')).toBeInTheDocument();
    });
    expect(within(screen.getByTestId('onboarding-provider-instagram')).queryByText('Connected')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Where do you want to publish?')).toBeInTheDocument();
  });

  it('does not show Connected for an account whose sync status is error', async () => {
    accountResponseQueue = [[YOUTUBE_ERROR_ACCOUNT as unknown as Record<string, unknown>], []];
    await openStep2List();
    await waitFor(() => {
      expect(accountResponseQueue).toHaveLength(1);
    });
    expect(within(screen.getByTestId('onboarding-provider-youtube')).queryByText('Connected')).not.toBeInTheDocument();
    expect(screen.queryByText('Connected')).not.toBeInTheDocument();
  });

  it('does not offer Continue for an error-status account in the connect view', async () => {
    const user = userEvent.setup();
    accountResponseQueue = [[YOUTUBE_ERROR_ACCOUNT as unknown as Record<string, unknown>], []];
    const dialog = await openStep2List();
    await waitFor(() => {
      expect(accountResponseQueue).toHaveLength(1);
    });
    await user.click(screen.getByTestId('onboarding-provider-youtube'));
    expect(within(dialog).getByRole('button', { name: 'Connect an account' })).toBeInTheDocument();
    expect(within(dialog).queryByText('Connected')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('shows the load error when the accounts read fails', async () => {
    const user = userEvent.setup();
    accountFetchFails = true;
    const dialog = await openStep2List();
    await waitFor(() => {
      expect(within(dialog).getByText('We could not load the accounts.')).toBeInTheDocument();
    });
    expect(within(screen.getByTestId('onboarding-provider-youtube')).queryByText('Connected')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('onboarding-provider-youtube'));
    await waitFor(() => {
      expect(within(dialog).getByText('We could not load the accounts.')).toBeInTheDocument();
    });
    expect(within(dialog).queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('opens the inline connect view on tap and stays on step 2', async () => {
    const user = userEvent.setup();
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-youtube'));
    expect(within(dialog).getByText('Step 2 of 4')).toBeInTheDocument();
    expect(within(dialog).getByTestId('onboarding-provider-back')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Connect an account' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
  });

  it('returns to the provider list from the back button', async () => {
    const user = userEvent.setup();
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-youtube'));
    await user.click(within(dialog).getByTestId('onboarding-provider-back'));
    expect(within(dialog).getByText('Where do you want to publish?')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-provider-instagram')).toBeInTheDocument();
  });

  it('connects YouTube inline and shows Connected plus Continue', async () => {
    const user = userEvent.setup();
    accountResponseQueue = [[], [YOUTUBE_ACCOUNT as unknown as Record<string, unknown>]];
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-youtube'));
    await user.click(within(dialog).getByRole('button', { name: 'Connect an account' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/google-oauth/start');
    });
    expect(window.open).toHaveBeenCalledWith(
      'https://accounts.google.com/o/oauth2/auth',
      'YouTube OAuth',
      expect.any(String),
    );
    dispatchOAuthMessage('youtube-oauth-success');
    await waitFor(() => {
      expect(within(dialog).getByText('Connected')).toBeInTheDocument();
    });
    expect(within(dialog).getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(within(dialog).getByText('Your AI assistant (optional)')).toBeInTheDocument();
  });

  it('shows the OAuth error inline and stays on step 2', async () => {
    const user = userEvent.setup();
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-youtube'));
    await user.click(within(dialog).getByRole('button', { name: 'Connect an account' }));
    await waitFor(() => {
      expect(window.open).toHaveBeenCalled();
    });
    dispatchOAuthMessage('youtube-oauth-error', 'YouTube refused the connection.');
    await waitFor(() => {
      expect(within(dialog).getByText('YouTube refused the connection.')).toBeInTheDocument();
    });
    expect(within(dialog).getByText('Step 2 of 4')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeInTheDocument();
  });

  it('connects Bluesky inline with handle plus app password', async () => {
    const user = userEvent.setup();
    accountResponseQueue = [[], [BLUESKY_ACCOUNT as unknown as Record<string, unknown>]];
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-bluesky'));
    await user.type(screen.getByTestId('bluesky-handle-input'), 'alice.bsky.social');
    await user.type(screen.getByTestId('bluesky-password-input'), 'app-password-1');
    await user.click(screen.getByTestId('bluesky-connect-button'));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => url === '/api/bluesky-connect')).toBe(true);
    });
    const postCall = fetchMock.mock.calls.find(([url]) => url === '/api/bluesky-connect');
    const body = postCall?.[1]?.body as FormData;
    expect(body.get('handle')).toBe('alice.bsky.social');
    expect(body.get('appPassword')).toBe('app-password-1');
    await waitFor(() => {
      expect(within(dialog).getByText('Connected')).toBeInTheDocument();
    });
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(within(dialog).getByText('Your AI assistant (optional)')).toBeInTheDocument();
  });

  it('explains missing key fields instead of doing nothing', async () => {
    const user = userEvent.setup();
    await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-bluesky'));
    await user.click(screen.getByTestId('bluesky-connect-button'));
    expect(screen.getByTestId('bluesky-connect-error')).toHaveTextContent('Fill in both boxes, then tap Connect.');
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/bluesky-connect')).toBe(false);
  });

  it('connects a key provider when Enter is pressed in the form', async () => {
    const user = userEvent.setup();
    accountResponseQueue = [[], [BLUESKY_ACCOUNT as unknown as Record<string, unknown>]];
    await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-bluesky'));
    await user.type(screen.getByTestId('bluesky-handle-input'), 'alice.bsky.social');
    await user.type(screen.getByTestId('bluesky-password-input'), 'app-password-1');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => url === '/api/bluesky-connect')).toBe(true);
    });
  });

  it('shows the Bluesky connect error inline and clears the password', async () => {
    const user = userEvent.setup();
    connectResponse = { ok: false, body: {} };
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-bluesky'));
    await user.type(screen.getByTestId('bluesky-handle-input'), 'alice.bsky.social');
    const passwordInput = screen.getByTestId('bluesky-password-input');
    await user.type(passwordInput, 'wrong-password');
    await user.click(screen.getByTestId('bluesky-connect-button'));
    await waitFor(() => {
      expect(within(dialog).getByText('Could not connect: check the handle and the app password.')).toBeInTheDocument();
    });
    expect(passwordInput).toHaveValue('');
    expect(screen.getByTestId('bluesky-handle-input')).toHaveValue('alice.bsky.social');
    expect(within(dialog).getByText('Step 2 of 4')).toBeInTheDocument();
    expect(notifyIfSessionExpired).toHaveBeenCalledTimes(1);
    expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });

  it('delegates the session-expiry redirect on a 401 credential POST', async () => {
    const user = userEvent.setup();
    connectResponse = { ok: false, status: 401, body: {} };
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-bluesky'));
    await user.type(screen.getByTestId('bluesky-handle-input'), 'alice.bsky.social');
    await user.type(screen.getByTestId('bluesky-password-input'), 'app-password-1');
    await user.click(screen.getByTestId('bluesky-connect-button'));
    await waitFor(() => {
      expect(within(dialog).getByText('Could not connect: check the handle and the app password.')).toBeInTheDocument();
    });
    expect(notifyIfSessionExpired).toHaveBeenCalledTimes(1);
    expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.objectContaining({ status: 401 }));
    expect(within(dialog).getByText('Step 2 of 4')).toBeInTheDocument();
  });

  it('maps a rejected 3Speak key to the specific error', async () => {
    const user = userEvent.setup();
    connectResponse = { ok: false, body: { code: 'THREESPEAK_CREDENTIAL_REJECTED' } };
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-3speak'));
    await user.type(screen.getByTestId('3speak-handle-input'), 'alice');
    await user.type(screen.getByTestId('3speak-password-input'), 'wrong-key');
    await user.click(screen.getByTestId('3speak-connect-button'));
    await waitFor(() => {
      expect(
        within(dialog).getByText('3Speak rejected this username or posting key — check both and try again.'),
      ).toBeInTheDocument();
    });
    const postCall = fetchMock.mock.calls.find(([url]) => url === '/api/threespeak-connect');
    const body = postCall?.[1]?.body as FormData;
    expect(body.get('username')).toBe('alice');
    expect(body.get('postingKey')).toBe('wrong-key');
  });

  it('connects Rumble inline with channel ID plus access token', async () => {
    const user = userEvent.setup();
    accountResponseQueue = [[], [RUMBLE_ACCOUNT as unknown as Record<string, unknown>]];
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-rumble'));
    await user.type(screen.getByTestId('rumble-handle-input'), 'ch-1');
    await user.type(screen.getByTestId('rumble-password-input'), 't'.repeat(40));
    await user.click(screen.getByTestId('rumble-connect-button'));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => url === '/api/rumble-connect')).toBe(true);
    });
    const postCall = fetchMock.mock.calls.find(([url]) => url === '/api/rumble-connect');
    const body = postCall?.[1]?.body as FormData;
    expect(body.get('channelId')).toBe('ch-1');
    expect(body.get('accessToken')).toBe('t'.repeat(40));
    await waitFor(() => {
      expect(within(dialog).getByText('Connected')).toBeInTheDocument();
    });
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(within(dialog).getByText('Your AI assistant (optional)')).toBeInTheDocument();
  });

  it('connects Telegram inline with the setup guide, sending the picked kind', async () => {
    const user = userEvent.setup();
    accountResponseQueue = [[], [TELEGRAM_ACCOUNT as unknown as Record<string, unknown>]];
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-telegram'));
    expect(within(dialog).getByText('accounts.telegramSetupAddChannel')).toBeInTheDocument();
    await user.click(screen.getByTestId('telegram-kind-group'));
    expect(within(dialog).getByText('accounts.telegramSetupAddGroup')).toBeInTheDocument();
    await user.type(screen.getByTestId('telegram-handle-input'), '-1001');
    await user.type(screen.getByTestId('telegram-password-input'), `123456789:${'A'.repeat(35)}`);
    await user.click(screen.getByTestId('telegram-connect-button'));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => url === '/api/telegram-connect')).toBe(true);
    });
    const postCall = fetchMock.mock.calls.find(([url]) => url === '/api/telegram-connect');
    const body = postCall?.[1]?.body as FormData;
    expect(body.get('chatId')).toBe('-1001');
    expect(body.get('botToken')).toBe(`123456789:${'A'.repeat(35)}`);
    expect(body.get('chatType')).toBe('group');
    await waitFor(() => {
      expect(within(dialog).getByText('Connected')).toBeInTheDocument();
    });
  });

  it('names the Telegram fix the route reports instead of the generic error', async () => {
    const user = userEvent.setup();
    connectResponse = { ok: false, status: 400, body: { success: false, code: 'TELEGRAM_CHAT_KIND_MISMATCH' } };
    const dialog = await openStep2List();
    await user.click(screen.getByTestId('onboarding-provider-telegram'));
    await user.type(screen.getByTestId('telegram-handle-input'), '@club');
    await user.type(screen.getByTestId('telegram-password-input'), `123456789:${'A'.repeat(35)}`);
    await user.click(screen.getByTestId('telegram-connect-button'));
    await waitFor(() => {
      expect(within(dialog).getByText('That chat is a group, not a channel. Pick Group above and try again.')).toBeInTheDocument();
    });
  });

  it('keeps step 2 across unmount and remount', async () => {
    const first = renderWizardWithClient();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Where do you want to publish?')).toBeInTheDocument();
    first.unmount();
    renderWizardWithClient();
    const reopened = await screen.findByRole('dialog');
    expect(within(reopened).getByText('Where do you want to publish?')).toBeInTheDocument();
    expect(within(reopened).getByText('Step 2 of 4')).toBeInTheDocument();
  });
});

describe('OnboardingWizard step 3', () => {
  beforeEach(() => {
    window.localStorage.clear();
    openAtStep(3);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('links the setup guide to /recipes in a new tab', async () => {
    renderWizard();
    await screen.findByRole('dialog');
    const link = screen.getByRole('link', { name: 'Open the setup guide' });
    expect(link).toHaveAttribute('href', '/recipes');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('marks the assistant as set up when an active API key exists', async () => {
    renderWizard({
      keys: [
        {
          id: 'key-1',
          name: 'Agent',
          keyPrefix: 'pe_live_',
          personaIds: null,
          approvalMode: 'approval',
          createdAt: '2026-12-01T00:00:00.000Z',
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    });
    await screen.findByRole('dialog');
    expect(await screen.findByText('Your assistant is set up.')).toBeInTheDocument();
  });

  it('does not ask the person to claim an agent they may not have connected', async () => {
    renderWizard();
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: /I connected my agent/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });
});

describe('OnboardingWizard step 4', () => {
  beforeEach(() => {
    window.localStorage.clear();
    openAtStep(4);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('sends questions to WhatsApp or Discord and asks for a GitHub star after connecting', async () => {
    renderWizard({ accounts: [YOUTUBE_ACCOUNT as unknown as Record<string, unknown>] });
    await screen.findByRole('dialog');
    expect(await screen.findByText('All set')).toBeInTheDocument();
    expect(screen.getByText('Connected: YouTube')).toBeInTheDocument();
    expect(screen.getByText('AI assistant (optional)')).toBeInTheDocument();
    const wa = screen.getByTestId('community-whatsapp');
    expect(wa).toHaveAttribute('href', expect.stringContaining('https://wa.me/351962248268'));
    expect(wa.getAttribute('href')).toContain(encodeURIComponent('Hi, I need help with Post Engineer.'));
    expect(screen.getByTestId('community-discord')).toHaveAttribute('href', 'https://discord.gg/ukmCXMCDJ');
    expect(screen.getByTestId('community-github-star')).toHaveAttribute('href', 'https://github.com/Ryan-Carloso/post-engineer');
    expect(screen.getByTestId('community-github-star')).toHaveTextContent('Star on GitHub');
    expect(screen.getByRole('link', { name: 'Set it up' })).toHaveAttribute('href', '/recipes');
  });

  it('shows the assistant line as connected when an active key exists', async () => {
    renderWizard({
      accounts: [YOUTUBE_ACCOUNT as unknown as Record<string, unknown>],
      keys: [
        {
          id: 'key-1',
          name: 'Agent',
          keyPrefix: 'pe_live_',
          personaIds: null,
          approvalMode: 'approval',
          createdAt: '2026-12-01T00:00:00.000Z',
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    });
    await screen.findByRole('dialog');
    expect(await screen.findByText('AI assistant connected')).toBeInTheDocument();
    expect(screen.queryByText('AI assistant (optional)')).not.toBeInTheDocument();
  });

  it('asks for an account instead of claiming all set when none is connected', async () => {
    const user = userEvent.setup();
    renderWizard();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('One last step')).toBeInTheDocument();
    expect(within(dialog).queryByText('All set')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('community-whatsapp')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Connect an account' }));
    expect(within(dialog).getByText('Where do you want to publish?')).toBeInTheDocument();
  });

  it('does not send the person back to connect when the account read fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/api/api-keys') {
          return { ok: true, json: async () => ({ success: true, keys: [] }) } as Response;
        }
        return { ok: false, status: 500, json: async () => ({}) } as Response;
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <OnboardingWizard />
      </QueryClientProvider>,
    );
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText("We couldn't check your account")).toBeInTheDocument();
    expect(within(dialog).getByText('We could not load the accounts.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Start publishing' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Connect an account' })).not.toBeInTheDocument();
  });

  it('goes back to the assistant step', async () => {
    const user = userEvent.setup();
    renderWizard({ accounts: [YOUTUBE_ACCOUNT as unknown as Record<string, unknown>] });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('onboarding-back'));
    expect(within(dialog).getByText('Your AI assistant (optional)')).toBeInTheDocument();
  });
});

describe('OnboardingWizardButton', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useOnboardingWizardStore.setState({ isOpen: false, step: 1 });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reopens the wizard from step 1', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(ONBOARDING_WIZARD_SEEN_KEY, '1');
    render(
      <>
        <OnboardingWizardButton testId="onboarding-reopen-button" />
        <OnboardingWizard />
      </>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('onboarding-reopen-button'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Welcome to Post Engineer')).toBeInTheDocument();
  });
});
