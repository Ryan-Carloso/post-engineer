import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  readPublishUsage: vi.fn(async () => ({ success: true, usage: null })),
  serverSignedIn: vi.fn(async () => true),
  redirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/headers', () => ({ cookies: mocks.cookies }));
vi.mock('@/lib/publish-usage-action', () => ({ readPublishUsage: mocks.readPublishUsage }));
vi.mock('@/lib/server-signed-in', () => ({ serverSignedIn: mocks.serverSignedIn }));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/'),
  useRouter: () => ({ push: vi.fn() }),
  redirect: mocks.redirect,
}));

vi.mock('@/lib/api', () => ({
  useSessionQuery: vi.fn(),
  useYouTubeAccountsQuery: vi.fn(),
  useInstagramAccountsQuery: vi.fn(),
  usePersonaListQuery: vi.fn(() => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() })),
}));

vi.mock('@/lib/ui', () => ({
  AccountsIcon: () => <span data-testid="icon-accounts" />,
  KeyIcon: () => <span data-testid="icon-key" />,
  GlobeIcon: () => <span data-testid="icon-globe" />,
  CoinsIcon: () => <span data-testid="icon-coins" />,
  ComposeIcon: () => <span data-testid="icon-compose" />,
  ProfileIcon: () => <span data-testid="icon-profile" />,
  CalendarIcon: () => <span data-testid="icon-calendar" />,
  MicIcon: () => <span data-testid="icon-mic" />,
  INPUT_CLASS: '',
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
  CheckIcon: () => <span data-testid="icon-check" />,
  AlertIcon: () => <span data-testid="icon-alert" />,
  PlayIcon: () => <span data-testid="icon-play" />,
  FilmIcon: () => <span data-testid="icon-film" />,
  ImageIcon: () => <span data-testid="icon-image" />,
  UploadIcon: () => <span data-testid="icon-upload" />,
  ExternalLinkIcon: () => <span data-testid="icon-external" />,
  WhatsAppIcon: () => <span data-testid="icon-whatsapp" />,
  GitHubIcon: () => <span data-testid="icon-github" />,
  formatCount: (v: string) => v ?? '0',
  formatFileSize: (v: number) => `${v} B`,
}));


vi.mock('@/lib/store', () => ({
  useUploadStore: Object.assign(vi.fn(() => ({})), {
    getState: vi.fn(() => ({
      selectedAccountIds: { youtube: [], instagram: [] },
      toggleSelectedAccount: vi.fn(),
      file: null,
      igFile: null,
      title: '',
      description: '',
      tags: '',
      privacyStatus: 'private',
      result: null,
      igResult: null,
      igCaption: '',
      igCaptionEdited: false,
      ytTitleOverride: '',
      ytDescriptionOverride: '',
      igCaptionOverride: '',
      ytThumbnail: null,
      setTitle: vi.fn(),
      setDescription: vi.fn(),
      setTags: vi.fn(),
      setPrivacyStatus: vi.fn(),
      setFile: vi.fn(),
      setIgFile: vi.fn(),
      setIgCaption: vi.fn(),
      setIgCaptionEdited: vi.fn(),
      setResult: vi.fn(),
      setIgResult: vi.fn(),
      setYtTitleOverride: vi.fn(),
      setYtDescriptionOverride: vi.fn(),
      setIgCaptionOverride: vi.fn(),
      setYtThumbnail: vi.fn(),
      setMode: vi.fn(),
      clearSelectedAccounts: vi.fn(),
      resolveContent: vi.fn(() => ({ title: '', description: '', igCaption: '' })),
      resetForm: vi.fn(),
      resetIgForm: vi.fn(),
    })),
    setState: vi.fn(),
  }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({ error: null }),
      getUser: vi.fn().mockResolvedValue({ data: { user: { user_metadata: {} } }, error: null }),
      updateUser: vi.fn().mockResolvedValue({ error: null }),
    },
  }),
}));

vi.mock('@/lib/client-analytics', () => ({
  trackClientEvent: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const t = (key: string) => key;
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

import MainLayout from '../layout';
import { SUPPORT_EMAIL } from '@/components/ui/pricing-contact';
import { useSessionQuery } from '@/lib/api';
import { usePathname } from 'next/navigation';
import { GITHUB_STAR_PENDING_KEY } from '@/components/github-star-prompt';

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  Wrapper.displayName = 'MainLayoutWrapper';
  return Wrapper;
}

async function renderMainLayout(children: ReactNode = 'child') {
  return render(await MainLayout({ children }), { wrapper: createWrapper() });
}

function signedIn(metadata: Record<string, string>): void {
  vi.mocked(useSessionQuery).mockReturnValue({
    data: { id: 'u1', email: 'test@example.com', user_metadata: metadata },
    isLoading: false,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.serverSignedIn.mockResolvedValue(true);
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(useSessionQuery).mockReturnValue({
    data: null,
    isLoading: false,
  } as never);
  vi.mocked(usePathname).mockReturnValue('/');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('app/(main)/layout — MainLayout', () => {
  it('renders the shell in wakeup mode after checking the session', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    await renderMainLayout();
    expect(screen.getByTestId('nav-brand')).toBeInTheDocument();
    expect(mocks.serverSignedIn).toHaveBeenCalledWith('[main-layout]');
  });

  it.each(['/account', '/posts', '/accounts/connect/blogger'])(
    'calls the usage action, which notes the user activity, when hosted %s loads',
    async (pathname) => {
      vi.stubEnv('SELF_HOSTED', '');
      vi.mocked(usePathname).mockReturnValue(pathname);
      await renderMainLayout();
      await waitFor(() => expect(mocks.readPublishUsage).toHaveBeenCalledTimes(1));
    },
  );

  it('does not call the usage action when self-hosted', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    await renderMainLayout();
    expect(mocks.readPublishUsage).not.toHaveBeenCalled();
  });

  it('support link uses the shared support email, not a hardcoded copy', async () => {
    signedIn({ name: 'User' });
    await renderMainLayout();
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    const supportLinks = within(screen.getByTestId('account-menu')).getAllByText('footer.support');
    expect(supportLinks.length).toBeGreaterThan(0);
    for (const link of supportLinks) {
      expect(link.closest('a')).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    }
  });

  it('renders no token balance badge and no billing link', async () => {
    await renderMainLayout();
    expect(screen.queryByTestId('token-balance')).toBeNull();
    expect(screen.queryByTestId('profile-billing-link')).toBeNull();
  });

  it('does not render sidebar user when no session', async () => {
    vi.mocked(useSessionQuery).mockReturnValue({ data: null, isLoading: false } as never);
    await renderMainLayout();
    expect(screen.queryByText('nav.signedInAs')).toBeNull();
  });

  it('switches locale from the account menu', async () => {
    signedIn({ name: 'User' });
    await renderMainLayout();
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    const ptBtn = screen.getByText('PT');
    const enBtn = screen.getByText('EN');
    fireEvent.click(enBtn);
    expect(enBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(ptBtn);
    expect(ptBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks for a GitHub star when a prompt is pending after the first persona', async () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    await renderMainLayout();
    expect(await screen.findByRole('dialog')).toHaveTextContent('githubStar.title');
  });

  it('asks for no GitHub star when nothing is pending', async () => {
    await renderMainLayout();
    expect(screen.queryByText('githubStar.title')).not.toBeInTheDocument();
  });

  it('shows the photo on the account button when there is one', async () => {
    signedIn({ avatar_url: 'https://example.com/avatar.png', name: 'A' });
    await renderMainLayout();
    const photo = within(screen.getByTestId('account-menu-trigger')).getByRole('img', { name: 'A' });
    expect(photo).toHaveAttribute('src', 'https://example.com/avatar.png');
  });

  it('shows the notifications bell next to the account menu, with no badge when nothing needs attention', async () => {
    signedIn({ name: 'Header User' });
    await renderMainLayout();
    expect(screen.getByTestId('notifications-trigger')).toBeInTheDocument();
    expect(screen.queryByTestId('notifications-badge')).not.toBeInTheDocument();
  });

  it('falls back to the initial on the account button', async () => {
    signedIn({ name: 'Header User' });
    await renderMainLayout();
    expect(screen.getByTestId('account-menu-trigger')).toHaveTextContent('H');
  });

  it.each([
    [{ name: 'Test User' }, 'Test User'],
    [{ user_name: 'ghuser' }, 'ghuser'],
    [{ provider_id: 'pid123' }, 'pid123'],
  ])('names the account in the menu from %j', async (metadata, name) => {
    signedIn(metadata);
    await renderMainLayout();
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    expect(within(screen.getByTestId('account-menu')).getByText(name)).toBeInTheDocument();
    expect(screen.getByTestId('profile-user-link')).toHaveAttribute('href', '/account');
  });

  describe('navigation', () => {
    const navs = () => screen.getAllByRole('navigation', { name: 'nav.primaryNavigation' });

    it('has the same three places on the top bar and on the phone dock', async () => {
      await renderMainLayout();
      expect(navs()).toHaveLength(2);
      for (const nav of navs()) {
        const links = within(nav).getAllByRole('link');
        expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
          ['nav.home', '/posts'],
          ['nav.channels', '/personas'],
          ['nav.agent', '/recipes'],
        ]);
        expect(within(nav).queryAllByRole('button')).toEqual([]);
      }
    });

    it('starts a new post from any page', async () => {
      vi.mocked(usePathname).mockReturnValue('/recipes');
      await renderMainLayout();
      const starts = screen.getAllByRole('link', { name: 'posts.newPostAction' });
      expect(starts.map((link) => link.getAttribute('href'))).toEqual(['/posts/new', '/posts/new']);
    });

    it('hides the new post buttons while a post is being written', async () => {
      vi.mocked(usePathname).mockReturnValue('/posts/new');
      await renderMainLayout();
      expect(screen.queryByRole('link', { name: 'posts.newPostAction' })).not.toBeInTheDocument();
    });

    it.each([
      ['/posts', ['/posts']],
      ['/posts/abc', ['/posts']],
      ['/persona', ['/personas']],
      ['/personas/abc', ['/personas']],
      ['/accounts/connect/tumblr', ['/personas']],
      ['/recipes', ['/recipes']],
      ['/recipes/daily-news', ['/recipes']],
      ['/account', []],
      ['/', []],
    ])('on %s marks %j as current', async (pathname, current) => {
      vi.mocked(usePathname).mockReturnValue(pathname);
      await renderMainLayout();
      for (const nav of navs()) {
        const active = within(nav).getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
        expect(active.map((link) => link.getAttribute('href'))).toEqual(current);
      }
    });
  });
});
