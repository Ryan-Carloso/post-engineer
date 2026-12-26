import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('@/lib/api', () => ({
  usePersonaListQuery: vi.fn(),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: '',
  ProfileIcon: () => <span data-testid="icon-sparkles" />,
  ImageIcon: () => <span data-testid="icon-image" />,
  MicIcon: () => <span data-testid="icon-mic" />,
  PlusIcon: () => <span data-testid="icon-plus" />,
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
  GlobeIcon: () => <span data-testid="icon-globe" />,
  TrashIcon: () => <span data-testid="icon-trash" />,
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  return {
    useI18n: () => ({ t, locale: 'pt', setLocale: vi.fn() }),
    I18nProvider,
  };
});

vi.mock('../../accounts/accounts-section', () => ({ AccountsSection: () => <section data-testid="accounts-section" /> }));

import PersonasPage from '../page';
import { usePersonaListQuery } from '@/lib/api';
import { I18nProvider } from '@/lib/i18n/provider';

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <I18nProvider>{children}</I18nProvider>
      </QueryClientProvider>
    );
  }
  Wrapper.displayName = 'PersonasWrapper';
  return Wrapper;
}

const PERSONAS = [
  { id: 'p-1', name: 'Ana Voyeur', createdAt: '2026-08-29T00:00:00Z', voiceId: 'calm', language: 'pt', videoAspect: '9:16' },
  { id: 'p-2', name: 'Bruno Grave', createdAt: '2026-08-28T00:00:00Z', voiceAudioUrl: 'https://x/voz.mp3' },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(usePersonaListQuery).mockReturnValue({
    data: PERSONAS,
    isLoading: false,
  } as never);
});

describe('app/(main)/personas/page — PersonasPage', () => {
  it('keeps the header and shows a delayed loading status while the list is loading', async () => {
    vi.mocked(usePersonaListQuery).mockReturnValue({ data: undefined, isLoading: true } as never);
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.getByText('nav.channels')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    expect(await screen.findByRole('status', { name: 'loading.page' })).toBeInTheDocument();
  });

  it('does not show the empty state before the list has delivered data', async () => {
    vi.mocked(usePersonaListQuery).mockReturnValue({ data: undefined, isLoading: false } as never);
    render(<PersonasPage />, { wrapper: createWrapper() });

    expect(await screen.findByRole('status', { name: 'loading.page' })).toBeInTheDocument();
    expect(screen.queryByText('personas.emptyTitle')).toBeNull();
  });

  it('shows recovery UI when the list fails', () => {
    vi.mocked(usePersonaListQuery).mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isError: true,
      isFetching: false,
      refetch: vi.fn(),
    } as never);
    render(<PersonasPage />, { wrapper: createWrapper() });

    expect(screen.getByRole('heading', { name: 'personas.loadError' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'personas.tryAgain' })).toBeVisible();
  });

  it('shows empty state with create invitation when there are no personas', () => {
    vi.mocked(usePersonaListQuery).mockReturnValue({ data: [], isLoading: false } as never);
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.getByText('personas.emptyTitle')).toBeTruthy();
    expect(screen.getByText('personas.emptyHint')).toBeTruthy();
  });

  it('empty state CTA links to persona creation', () => {
    vi.mocked(usePersonaListQuery).mockReturnValue({ data: [], isLoading: false } as never);
    render(<PersonasPage />, { wrapper: createWrapper() });
    const cta = screen.getByRole('link', { name: 'personas.createNew' });
    expect(cta.getAttribute('href')).toBe('/persona');
  });

  it('keeps the networks on the same page as the personas', () => {
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.getByTestId('accounts-section')).toBeInTheDocument();
  });

  it('shows each persona name when personas exist', () => {
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.getByText('Ana Voyeur')).toBeTruthy();
    expect(screen.getByText('Bruno Grave')).toBeTruthy();
    expect(screen.queryByText('personas.emptyTitle')).toBeNull();
  });



  it('whole card is clickable and opens editing', () => {
    render(<PersonasPage />, { wrapper: createWrapper() });
    const editLinks = screen.getAllByRole('link', { name: /Ana Voyeur|Bruno Grave/ });
    expect(editLinks).toHaveLength(2);
    expect(editLinks[0].getAttribute('href')).toBe('/personas/p-1');
    expect(editLinks[1].getAttribute('href')).toBe('/personas/p-2');
  });

  it('keeps edit and delete out of the card, on the persona page', () => {
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.queryByRole('link', { name: 'personas.edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'personas.delete' })).toBeNull();
  });

  it('shows the bound publishing accounts on the card', () => {
    vi.mocked(usePersonaListQuery).mockReturnValue({
      data: [
        {
          id: 'p-bound',
          name: 'Bound Bea',
          createdAt: '2026-08-29T00:00:00Z',
          boundAccounts: {
            youtube: ['UC-1', 'UC-2'],
            instagram: ['ig-1'],
            bluesky: [],
            linkedin: [],
            threads: [],
            facebook: [],
            pinterest: [],
            '3speak': [],
            rumble: [],
            fanvue: [],
            telegram: [],
            tumblr: [], ghost: [],
            wordpress: [],
            blogger: [],
            devto: [],
            mastodon: [],
            hashnode: [],
          },
        },
      ],
      isLoading: false,
    } as never);
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.getByText('personas.boundAccountsLabel')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'youtube' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'instagram' })).toBeInTheDocument();
    expect(screen.getByText('×2')).toBeInTheDocument();
    expect(screen.queryByText('personas.noBoundAccounts')).toBeNull();
  });

  it('warns when the persona binds no accounts', () => {
    vi.mocked(usePersonaListQuery).mockReturnValue({
      data: [
        {
          id: 'p-blank',
          name: 'Blank Bea',
          createdAt: '2026-08-29T00:00:00Z',
          boundAccounts: {
            youtube: [],
            instagram: [],
            bluesky: [],
            linkedin: [],
            threads: [],
            facebook: [],
            pinterest: [],
            '3speak': [],
            rumble: [],
            fanvue: [],
            telegram: [],
            tumblr: [], ghost: [],
            wordpress: [],
            blogger: [],
            devto: [],
            mastodon: [],
            hashnode: [],
          },
        },
      ],
      isLoading: false,
    } as never);
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.getByText('personas.noBoundAccounts')).toBeInTheDocument();
    expect(screen.queryByText('personas.boundAccountsLabel')).toBeNull();
  });

  it('warns when the binding is absent (legacy record)', () => {
    render(<PersonasPage />, { wrapper: createWrapper() });
    expect(screen.getAllByText('personas.noBoundAccounts')).toHaveLength(2);
  });
});
