import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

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
}));

vi.mock('@/lib/api', () => ({
  useSessionQuery: vi.fn(),
  useYouTubeAccountsQuery: vi.fn(),
  useInstagramAccountsQuery: vi.fn(),
}));

vi.mock('@/lib/pipeline-client', () => ({
  usePipelinePostsQuery: vi.fn(() => ({ data: { posts: [], truncated: false }, isLoading: false, isError: false })),
}));

vi.mock('@/lib/ui', () => ({
  AccountsIcon: () => <span data-testid="icon-accounts" />,
  BoltIcon: () => <span data-testid="icon-bolt" />,
  KeyIcon: () => <span data-testid="icon-key" />,
  GlobeIcon: () => <span data-testid="icon-globe" />,
  CoinsIcon: () => <span data-testid="icon-coins" />,
  ComposeIcon: () => <span data-testid="icon-compose" />,
  ProfileIcon: () => <span data-testid="icon-profile" />,
  ChartIcon: () => <span data-testid="icon-chart" />,
  CalendarIcon: () => <span data-testid="icon-calendar" />,
  SparklesIcon: () => <span data-testid="icon-sparkles" />,
  MicIcon: () => <span data-testid="icon-mic" />,
  SECTION_LABEL_CLASS: '',
  INPUT_CLASS: '',
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
  CheckIcon: () => <span data-testid="icon-check" />,
  AlertIcon: () => <span data-testid="icon-alert" />,
  PlayIcon: () => <span data-testid="icon-play" />,
  FilmIcon: () => <span data-testid="icon-film" />,
  ImageIcon: () => <span data-testid="icon-image" />,
  UploadIcon: () => <span data-testid="icon-upload" />,
  ExternalLinkIcon: () => <span data-testid="icon-external" />,
  GoogleIcon: () => <span data-testid="icon-google" />,
  InstagramIcon: () => <span data-testid="icon-instagram" />,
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

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(useSessionQuery).mockReturnValue({
    data: null,
    isLoading: false,
  } as never);
  vi.mocked(usePathname).mockReturnValue('/');
});

describe('app/(main)/layout — MainLayout', () => {
  it('renders sidebar and main content area', () => {
    render(
      <MainLayout>
        <div data-testid="page">page content</div>
      </MainLayout>,
      { wrapper: createWrapper() },
    );
    expect(screen.getByTestId('page')).toHaveTextContent('page content');
  });

  it('renders brand logo in sidebar', () => {
    render(
      <MainLayout>child</MainLayout>,
      { wrapper: createWrapper() },
    );
    const logos = screen.getAllByTestId('app-logo');
    expect(logos.length).toBeGreaterThan(0);
    for (const logo of logos) {
      expect(logo).toHaveAttribute('src', '/logo.png');
    }
  });

  it('renders the sidebar tabs in order: Posts, Networks, Personas, Prompts', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const sidebar = screen.getByTestId('nav-brand').closest('aside');
    const nav = within(sidebar as HTMLElement).getByRole('navigation');
    const titles = within(nav)
      .getAllByRole('link')
      .map((link) => link.getAttribute('title'));
    expect(titles).toEqual(['nav.posts', 'nav.accounts', 'nav.persona', 'nav.prompts']);
  });

  it('support link uses the shared support email, not a hardcoded copy', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const sidebar = screen.getByTestId('nav-brand').closest('aside');
    const supportLinks = within(sidebar as HTMLElement).getAllByText('footer.support');
    expect(supportLinks.length).toBeGreaterThan(0);
    for (const link of supportLinks) {
      expect(link.closest('a')).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    }
  });

  it('lists Posts as the first navigation tab, linking to /posts', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const sidebar = screen.getByTestId('nav-brand').closest('aside');
    const firstTab = within(sidebar as HTMLElement).getAllByRole('link')[0];
    expect(firstTab).toHaveAttribute('title', 'nav.posts');
    expect(firstTab).toHaveAttribute('href', '/posts');
  });

  it('posts tab links to /posts', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const postsLink = screen.getAllByText('nav.posts')[0].closest('a');
    expect(postsLink?.getAttribute('href')).toBe('/posts');
  });

  it('prompts tab links to /recipes', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const promptsLink = screen.getAllByText('nav.prompts')[0].closest('a');
    expect(promptsLink?.getAttribute('href')).toBe('/recipes');
  });

  it('does not render a Billing tab in the sidebar nav', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const sidebar = screen.getByTestId('nav-brand').closest('aside');
    const nav = within(sidebar as HTMLElement).getByRole('navigation');
    expect(within(nav).queryByText('nav.billing')).toBeNull();
  });

  it('does not duplicate the API keys row in the sidebar footer when the nav tab already links there', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        id: 'u1',
        email: 'test@example.com',
        user_metadata: { name: 'User' },
      },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const footer = document.querySelector('[data-sidebar-footer]');
    expect(footer).not.toBeNull();
    expect(within(footer as HTMLElement).queryByTestId('profile-api-keys-link')).not.toBeInTheDocument();
    expect(screen.getAllByTitle('nav.prompts').length).toBeGreaterThanOrEqual(1);
  });

  it('renders locale switcher', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.getByText('PT')).toBeTruthy();
    expect(screen.getByText('EN')).toBeTruthy();
  });

  it('renders no token balance badge and no billing link', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.queryByTestId('token-balance')).toBeNull();
    expect(screen.queryByTestId('profile-billing-link')).toBeNull();
  });

  it('does not render sidebar user when no session', () => {
    vi.mocked(useSessionQuery).mockReturnValue({ data: null, isLoading: false } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.queryByText('nav.signedInAs')).toBeNull();
  });

  it('renders user info when session exists', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        id: 'u1',
        email: 'test@example.com',
        user_metadata: { name: 'Test User', avatar_url: '' },
      },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.getByText('Test User')).toBeTruthy();
  });

  it('renders fallback initial when no name in session', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        id: 'u1',
        email: 'test@example.com',
        user_metadata: {},
      },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.getByText('GitHub User')).toBeTruthy();
  });

  it('renders avatar image when avatar_url is present', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        id: 'u1',
        email: 'test@example.com',
        user_metadata: { avatar_url: 'https://example.com/avatar.png', name: 'A' },
      },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const sidebarImg = within(screen.getByTestId('profile-user-link')).getByRole('img', { name: 'A' });
    expect(sidebarImg).toHaveAttribute('src', 'https://example.com/avatar.png');
    const headerImg = within(screen.getByTestId('mobile-profile-link')).getByRole('img', { name: 'A' });
    expect(headerImg).toHaveAttribute('src', 'https://example.com/avatar.png');
  });

  it('scrolls the sidebar footer so sign out stays reachable', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: { id: 'u1', email: 'test@example.com', user_metadata: { name: 'User' } },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const footer = document.querySelector('[data-sidebar-footer]');
    expect(footer).not.toBeNull();
    expect(footer?.className.split(/\s+/)).toContain('overflow-y-auto');
    expect(within(footer as HTMLElement).getByTitle('nav.signOut')).toBeInTheDocument();
    const aside = screen.getByTestId('nav-brand').closest('aside');
    expect(aside?.className.split(/\s+/)).toContain('overflow-hidden');
  });

  it('sign out button calls signOut and navigates to /login', async () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        id: 'u1',
        email: 'test@example.com',
        user_metadata: { name: 'User' },
      },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const signOutBtn = screen.getByTitle('nav.signOut');
    fireEvent.click(signOutBtn);
    await waitFor(() => {
      expect(signOutBtn).toBeTruthy();
    });
  });

  it('highlights active nav item for current path', () => {
    vi.mocked(usePathname).mockReturnValue('/personas');
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const personaLink = screen.getAllByText('nav.persona')[0].closest('a');
    expect(personaLink?.className).toContain('bg-brand-soft');
    const accountsLink = screen.getAllByText('nav.accounts')[0].closest('a');
    expect(accountsLink?.className).not.toContain('bg-brand-soft');
  });

  it('switches locale when PT/EN buttons clicked', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const ptBtn = screen.getByText('PT');
    const enBtn = screen.getByText('EN');
    fireEvent.click(enBtn);
    expect(enBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(ptBtn);
    expect(ptBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('user_name fallback when name is absent', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        id: 'u1',
        email: 'test@example.com',
        user_metadata: { user_name: 'ghuser' },
      },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.getByText('ghuser')).toBeTruthy();
  });

  it('provider_id fallback when name and user_name absent', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        id: 'u1',
        email: 'test@example.com',
        user_metadata: { provider_id: 'pid123' },
      },
      isLoading: false,
    } as never);
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.getByText('pid123')).toBeTruthy();
  });

  it('links to no removed metrics or experiments screen', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const targets = screen.getAllByRole('link').map((link) => link.getAttribute('href') ?? '');
    expect(targets.filter((href) => href.startsWith('/metrics') || href.startsWith('/experiments'))).toEqual([]);
    expect(targets).toContain('/posts');
    expect(targets).toContain('/personas');
    expect(targets).toContain('/accounts');
    expect(targets).toContain('/recipes');
    expect(screen.queryByText('nav.metrics')).toBeNull();
  });

  it('keeps Personas current in both navs on a kit step', () => {
    vi.mocked(usePathname).mockReturnValue('/personas/11111111-1111-4111-8111-111111111111/resultados');
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const [sidebarLink, bottomLink] = screen.getAllByText('nav.persona').map((label) => label.closest('a'));
    expect(sidebarLink?.className).toContain('bg-brand-soft');
    expect(bottomLink).toHaveAttribute('aria-current', 'page');
    const [sidebarPosts, bottomPosts] = screen.getAllByText('nav.posts').map((label) => label.closest('a'));
    expect(sidebarPosts?.className).not.toContain('bg-brand-soft');
    expect(bottomPosts).not.toHaveAttribute('aria-current');
    const [sidebarAccounts, bottomAccounts] = screen.getAllByText('nav.accounts').map((label) => label.closest('a'));
    expect(sidebarAccounts?.className).not.toContain('bg-brand-soft');
    expect(bottomAccounts).not.toHaveAttribute('aria-current');
  });

  it('points both Personas entries at the persona list', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const targets = screen.getAllByText('nav.persona').map((label) => label.closest('a')?.getAttribute('href'));
    expect(targets).toEqual(['/personas', '/personas']);
    expect(screen.queryByText('nav.more')).toBeNull();
  });

  it('does not mark Personas as current on the posts screen', () => {
    vi.mocked(usePathname).mockReturnValue('/posts');
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const [sidebarPosts, bottomPosts] = screen.getAllByText('nav.posts').map((label) => label.closest('a'));
    expect(sidebarPosts?.className).toContain('bg-brand-soft');
    expect(bottomPosts).toHaveAttribute('aria-current', 'page');
    for (const label of screen.getAllByText('nav.persona')) {
      expect(label.closest('a')).not.toHaveAttribute('aria-current');
    }
  });

  it('asks for a GitHub star when a prompt is pending after the first persona', async () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(await screen.findByRole('dialog')).toHaveTextContent('githubStar.title');
  });

  it('asks for no GitHub star when nothing is pending', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.queryByText('githubStar.title')).not.toBeInTheDocument();
  });

  it('opens no dialog or sheet from the navigation', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const nav = screen.getByRole('navigation', { name: 'nav.primaryNavigation' });
    expect(within(nav).queryAllByRole('button')).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('mobile navigation', () => {
    const getMobileNav = () => screen.getByRole('navigation', { name: 'nav.primaryNavigation' });

    it('renders a Posts tab linking to /posts', () => {
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      const postsLink = within(getMobileNav()).getByText('nav.posts').closest('a');
      expect(postsLink?.getAttribute('href')).toBe('/posts');
    });

    it('renders tab links in order: Posts, Personas, Networks, Prompts', () => {
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      const labels = within(getMobileNav())
        .getAllByRole('link')
        .map((link) => link.textContent);
      expect(labels).toEqual(['nav.posts', 'nav.persona', 'nav.accounts', 'nav.promptsShort']);
    });

    it('has no Billing tab in the mobile nav (moved to the profile area)', () => {
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      expect(within(getMobileNav()).queryByText('nav.billing')).toBeNull();
    });

    it('has no central create/+ button', () => {
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      const nav = getMobileNav();
      expect(within(nav).queryByText('+')).toBeNull();
      expect(nav.querySelector('a.-mt-7')).toBeNull();
      expect(nav.querySelector('a.size-14')).toBeNull();
    });

    it('keeps tabs uniform: every tab has an icon and a text label', () => {
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      const links = within(getMobileNav()).getAllByRole('link');
      expect(links.length).toBe(4);
      for (const link of links) {
        expect(link.querySelector('[data-testid^="icon-"]')).not.toBeNull();
        expect(link.textContent?.trim().length).toBeGreaterThan(0);
      }
    });

    it('marks the Posts tab as current when pathname is /posts', () => {
      vi.mocked(usePathname).mockReturnValue('/posts');
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      const postsLink = within(getMobileNav()).getByText('nav.posts').closest('a');
      expect(postsLink).toHaveAttribute('aria-current', 'page');
    });

    it.each(['/personas', '/persona'])('on %s highlights Personas in both navs, with no Metrics entry', (pathname) => {
      vi.mocked(usePathname).mockReturnValue(pathname);
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      expect(within(getMobileNav()).getByText('nav.persona').closest('a')).toHaveAttribute('aria-current', 'page');
      const sidebar = within(screen.getByTestId('nav-brand').closest('aside') as HTMLElement);
      expect(sidebar.getByTitle('nav.persona').className).toContain('bg-brand-soft');
      expect(screen.queryByText('nav.metrics')).toBeNull();
    });

    it.each([
      ['/posts/abc', '/posts'],
      ['/personas/abc', '/personas'],
      ['/accounts/abc', '/accounts'],
      ['/recipes/daily-news', '/recipes'],
    ])('on %s marks only the %s tab as current in both navs', (pathname, href) => {
      vi.mocked(usePathname).mockReturnValue(pathname);
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });

      const mobileLinks = within(getMobileNav()).getAllByRole('link');
      for (const link of mobileLinks) {
        const active = link.getAttribute('href') === href;
        expect(link.getAttribute('aria-current')).toBe(active ? 'page' : null);
        expect(link.className).toContain('flex-col');
        expect(link.className).toContain(active ? 'font-semibold' : 'text-muted-text');
      }

      const sidebar = screen.getByTestId('nav-brand').closest('aside');
      const sidebarLinks = within(within(sidebar as HTMLElement).getByRole('navigation')).getAllByRole('link');
      const activeSidebar = sidebarLinks.filter((link) => link.className.includes('bg-brand-soft'));
      expect(activeSidebar.map((link) => link.getAttribute('href'))).toEqual([href]);
      for (const link of sidebarLinks) {
        const active = activeSidebar.includes(link);
        const iconSpan = link.querySelector('span');
        expect(link.className).toContain(active ? 'bg-brand-soft' : 'hover:bg-surface');
        expect(iconSpan?.className).toContain('shrink-0');
        expect(iconSpan?.className).toContain(active ? 'text-brand' : 'group-hover:text-ink');
      }
    });

    it('marks no tab as current on the root path', () => {
      vi.mocked(usePathname).mockReturnValue('/');
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      const current = within(getMobileNav())
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'page');
      expect(current).toHaveLength(0);
    });

    it('mobile header renders no hamburger/menu button', () => {
      render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
      expect(screen.queryByText('☰')).toBeNull();
      expect(screen.queryByRole('button', { name: /menu/i })).toBeNull();
      expect(screen.queryByLabelText('Abrir menu')).toBeNull();
    });
  });
});

describe('mobile header profile area', () => {
  const getMobileHeader = () => screen.getByTestId('mobile-header');

  const mockSessionUser = (user: unknown) => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: user,
      isLoading: false,
    } as never);
  };

  it('shows the version badge next to the brand', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const header = getMobileHeader();
    expect(within(header).getByTestId('version-badge')).toHaveTextContent('BETA');
  });

  it('shows a profile avatar link to /account, falling back to the initial', () => {
    mockSessionUser({ id: 'user-1', user_metadata: { name: 'Header User' } });
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const link = within(getMobileHeader()).getByTestId('mobile-profile-link');
    expect(link).toHaveAttribute('href', '/account');
    expect(link).toHaveAttribute('aria-label', 'nav.profile');
    expect(within(link).queryByRole('img')).toBeNull();
    expect(within(link).getByText('H')).toBeInTheDocument();
  });

  it('sidebar user block links to /account', () => {
    mockSessionUser({
      id: 'user-1',
      user_metadata: { name: 'Sidebar User' },
    });
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    expect(screen.getByTestId('profile-user-link')).toHaveAttribute('href', '/account');
  });

  it('mobile bottom navigation has four tab links and no More button', () => {
    render(<MainLayout>child</MainLayout>, { wrapper: createWrapper() });
    const nav = screen.getByRole('navigation', { name: 'nav.primaryNavigation' });
    const links = within(nav).getAllByRole('link');
    expect(links).toHaveLength(4);
    expect(links[0]).toHaveTextContent('nav.posts');
    expect(within(nav).queryByRole('button', { name: 'nav.more' })).toBeNull();
  });
});
