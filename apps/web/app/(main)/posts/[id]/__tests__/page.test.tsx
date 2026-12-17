import '@testing-library/jest-dom/vitest';
import { HttpStatusError } from '@/lib/errors';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const pushMock = vi.fn();

const mockT = vi.fn((key: string, _vars?: Record<string, unknown>) => key);

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('next/navigation', () => ({
  useParams: vi.fn(() => ({ id: 'u1' })),
  useRouter: vi.fn(() => ({ push: pushMock })),
}));

vi.mock('@/lib/api', () => ({
  usePostDetailQuery: vi.fn(),
  useYouTubeAccountsQuery: vi.fn(),
  useInstagramAccountsQuery: vi.fn(),
  useLinkedinAccountsQuery: vi.fn(),
  useThreadsAccountsQuery: vi.fn(() => ({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null })),
  useFacebookAccountsQuery: vi.fn(() => ({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null })),
  useBlueskyAccountsQuery: vi.fn(),
  useUpdateSlotMutation: vi.fn(),
  useDeleteSlotMutation: vi.fn(),
}));

vi.mock('@/lib/api-first-comment', () => ({
  useUpdateFirstCommentMutation: vi.fn(),
}));

const mockIsMutating = vi.hoisted(() => vi.fn(() => 0));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>();
  return { ...actual, useIsMutating: mockIsMutating };
});

const retrySlotState = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, isError: false }));
vi.mock('@/lib/api-approval', () => ({
  useApproveSlotMutation: vi.fn(),
  useRetrySlotMutation: () => retrySlotState,
  RETRY_SLOT_MUTATION_KEY: ['retry-slot'],
}));

vi.mock('@/lib/api-replace-media', () => ({
  useReplaceSlotMediaMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false, isError: false })),
}));

vi.mock('@/lib/access-query', () => ({
  useAccessQuery: vi.fn(() => ({ data: { active: true, endsAt: '2030-01-01T00:00:00.000Z', reason: 'beta' } })),
}));
vi.mock('@/lib/api-slot-reschedule', () => ({
  useRescheduleSlotMutation: vi.fn(),
}));

vi.mock('@/lib/api-native-resync', () => ({
  useNativeResyncMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false, isError: false })),
}));

vi.mock('@/lib/social-accounts-queries', () => ({
  useRumbleAccountsQuery: vi.fn(() => ({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null })),
}));

vi.mock('@/lib/pinterest-accounts', () => ({
  usePinterestAccountsQuery: vi.fn(() => ({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null })),
}));

vi.mock('@/lib/fanvue-accounts', () => ({
  useFanvueAccountsQuery: vi.fn(() => ({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null })),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: 'input-class',
  SECTION_LABEL_CLASS: 'section-label-class',
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
  ExternalLinkIcon: () => <span data-testid="icon-external-link" />,
  GoogleIcon: () => <span data-testid="icon-google" />,
  InstagramIcon: () => <span data-testid="icon-instagram" />,
}));

vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = vi.fn(() => ({ t: mockT, locale: 'en', setLocale: vi.fn() }));
  return { useI18n, I18nProvider };
});

import DetailPage from '../page';
import { ptDictionary } from '@/lib/i18n/pt';
import { enDictionary } from '@/lib/i18n/en';
import {
  usePostDetailQuery,
  useYouTubeAccountsQuery,
  useInstagramAccountsQuery,
  useLinkedinAccountsQuery,
  useBlueskyAccountsQuery,
  useUpdateSlotMutation,
  useDeleteSlotMutation,
} from '@/lib/api';
import { useParams } from 'next/navigation';
import { useI18n } from '@/lib/i18n/provider';
import { useRescheduleSlotMutation } from '@/lib/api-slot-reschedule';
import { useUpdateFirstCommentMutation } from '@/lib/api-first-comment';
import { useApproveSlotMutation } from '@/lib/api-approval';

const SLOT_SCHEDULE = {
  id: 's1',
  personaId: 'p1',
  providers: ['youtube'],
  youtubeAccountIds: ['ch1'],
  instagramAccountIds: [],
  linkedinAccountIds: [],
  timezone: 'Europe/Lisbon',
  publishMode: 'scheduled',
};

function slotPayload(
  overrides: Record<string, unknown> = {},
  topOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    slot: {
      id: 'u1',
      scheduleId: 's1',
      slotAt: '2030-06-01T10:00:00.000Z',
      status: 'ready',
      title: 'Upcoming topic',
      description: 'Line one\nLine two with links',
      error: null,
      publishedAt: null,
      publishLinks: [],
      userNotices: [],
      providerFailures: [],
      firstComment: null,
      commentWarnings: [],
      postUrl: null,
      retry: null,
      ...overrides,
    },
    schedule: SLOT_SCHEDULE,
    persona: { id: 'p1', name: 'Viva Leve' },
    prompt: null,
    script: null,
    metrics: [],
    ...topOverrides,
  };
}

const PUBLISHED_PAYLOAD = slotPayload({
  id: 'r1',
  status: 'published',
  title: 'Past topic',
  publishedAt: '2020-01-01T10:05:00.000Z',
});

const FAILED_PAYLOAD = slotPayload({
  id: 'r2',
  status: 'failed',
  title: 'Failed topic',
  error: 'Upload failed',
  publishedAt: null,
  retry: 'available',
  firstComment: 'Old comment',
});

function mockQueries(overrides: {
  slot?: Record<string, unknown> | null;
  slotLoading?: boolean;
  error?: Error;
} = {}) {
  vi.mocked(usePostDetailQuery).mockImplementation((id: string) => {
    const slotPayloadId = ((overrides.slot as { slot?: { id?: string } } | null)?.slot as { id?: string } | undefined)?.id ?? 'u1';
    const isFixtureId = id === slotPayloadId;
    if (overrides.error !== undefined) {
      return { data: undefined, isLoading: false, isError: true, error: overrides.error } as never;
    }
    if (overrides.slotLoading) {
      return { data: undefined, isLoading: true, isError: false, error: null } as never;
    }
    let data: unknown = null;
    if (isFixtureId) {
      data = overrides.slot === null ? null : (overrides.slot ?? slotPayload());
    } else if (overrides.slot) {
      data = overrides.slot;
    }
    return {
      data: data as never,
      isLoading: false,
      isError: false,
      error: null,
    } as never;
  });
  vi.mocked(useYouTubeAccountsQuery).mockReturnValue({
    data: { authenticated: true, accounts: [{ channelId: 'ch1', channelName: 'Europa Na Estrada' }] },
  } as never);
  vi.mocked(useInstagramAccountsQuery).mockReturnValue({
    data: { authenticated: true, accounts: [] },
  } as never);
  vi.mocked(useLinkedinAccountsQuery).mockReturnValue({
    data: { authenticated: true, accounts: [] },
  } as never);
  vi.mocked(useBlueskyAccountsQuery).mockReturnValue({
    data: { authenticated: true, accounts: [] },
  } as never);
}

function mockMutations() {
  vi.mocked(useUpdateSlotMutation).mockReturnValue({
    mutate: vi.fn((...args: unknown[]) => {
      const options = args[args.length - 1] as { onSuccess?: () => void } | undefined;
      options?.onSuccess?.();
    }),
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
    isError: false,
    error: null,
  } as never);
  vi.mocked(useDeleteSlotMutation).mockReturnValue({
    mutate: vi.fn((...args: unknown[]) => {
      const options = args[args.length - 1] as { onSuccess?: () => void } | undefined;
      options?.onSuccess?.();
    }),
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
    isError: false,
    error: null,
  } as never);
  vi.mocked(useUpdateFirstCommentMutation).mockReturnValue({
    mutate: vi.fn((...args: unknown[]) => {
      const options = args[args.length - 1] as { onSuccess?: () => void } | undefined;
      options?.onSuccess?.();
    }),
    isPending: false,
    isError: false,
    error: null,
  } as never);
  vi.mocked(useRescheduleSlotMutation).mockReturnValue({
    mutate: vi.fn((...args: unknown[]) => {
      const options = args[args.length - 1] as { onSuccess?: () => void } | undefined;
      options?.onSuccess?.();
    }),
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
    isError: false,
    error: null,
  } as never);
  vi.mocked(useApproveSlotMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue('ready'),
    isPending: false,
    isError: false,
    error: null,
  } as never);
}

beforeEach(() => {
  retrySlotState.mutate.mockReset();
  retrySlotState.mutate.mockImplementation((_id: unknown, options?: { onSuccess?: () => void }) => options?.onSuccess?.());
  retrySlotState.isPending = false;
  retrySlotState.isError = false;
  mockIsMutating.mockReturnValue(0);
  vi.clearAllMocks();
  vi.mocked(useI18n).mockReturnValue({ t: mockT, locale: 'en', setLocale: vi.fn() });
  mockQueries();
  mockMutations();
  vi.mocked(useParams).mockReturnValue({ id: 'u1' });
});

describe('PostDetailPage', () => {
  it('shows the scrubbed load error detail under the generic copy', () => {
    mockQueries({ error: new Error('Request failed with token=supersecretvalue123') });
    render(<DetailPage />);
    expect(screen.getByText('posts.detailLoadError')).toBeInTheDocument();
    expect(screen.getByText(/Request failed/)).toBeInTheDocument();
    expect(screen.queryByText(/supersecretvalue123/)).toBeNull();
    expect(screen.getByRole('button', { name: 'posts.detailRetry' })).toBeInTheDocument();
  });

  it('shows the ready slot with its caption and the edit/delete actions', async () => {
    const user = userEvent.setup();
    render(<DetailPage />);

    expect(screen.getByText('Upcoming topic')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Viva Leve' })).toBeInTheDocument();
    expect(screen.queryByLabelText('posts.metricsTitle')).toBeNull();

    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.getByLabelText('posts.titleLabel')).toHaveValue('Upcoming topic');
    expect(screen.getByLabelText('posts.descriptionLabel')).toHaveValue('Line one\nLine two with links');
    expect(screen.getByLabelText('posts.firstCommentLabel')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'posts.editDescription' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'posts.editFirstComment' })).toBeNull();
    expect(screen.queryByLabelText('posts.metricsTitle')).toBeNull();
    expect(screen.getByRole('button', { name: 'posts.delete' })).toBeInTheDocument();
  });

  it('shows the native scheduling state of the accounts on the network', () => {
    mockQueries({
      slot: slotPayload(
        { status: 'ready' },
        {
          nativeAccounts: [
            {
              provider: 'youtube',
              accountId: 'ch1',
              accountLabel: 'Europa Na Estrada',
              status: 'out_of_sync',
              publishAt: '2030-06-01T10:00:00.000Z',
              remoteUrl: null,
              outOfSyncReason: 'the edit was refused',
              canResync: true,
            },
          ],
        },
      ),
    });
    render(<DetailPage />);
    const section = screen.getByTestId('native-accounts-section');
    expect(within(section).getByText('Europa Na Estrada')).toBeInTheDocument();
    expect(screen.getByTestId('native-resync-youtube-ch1')).toHaveTextContent('posts.nativeResync');
  });

  it('shows no network section for a post that is not scheduled on a network', () => {
    render(<DetailPage />);
    expect(screen.queryByTestId('native-accounts-section')).toBeNull();
  });

  it('shows the description below the video, on the left', () => {
    render(<DetailPage />);
    expect(screen.getByText(/Line one/)).toBeInTheDocument();
    expect(screen.getByText(/Line two with links/)).toBeInTheDocument();
  });

  it('uses the YouTube thumbnail as the video cover until play is pressed', async () => {
    mockQueries({
      slot: slotPayload({
        media: { kind: 'upload', url: 'https://signed.test/clip.mp4', contentType: 'video/mp4' },
        customThumbnailUrl: 'https://signed.test/thumb.jpg',
      }),
    });
    const user = userEvent.setup();
    const { container } = render(<DetailPage />);
    expect(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle' })).toHaveAttribute(
      'src',
      'https://signed.test/thumb.jpg',
    );
    expect(container.querySelector('video')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'posts.playVideo' }));
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://signed.test/clip.mp4');
  });

  it('shows the empty description fallback when there is none', () => {
    mockQueries({ slot: slotPayload({ description: null }) });
    render(<DetailPage />);
    expect(screen.getByText('posts.descriptionNone')).toBeInTheDocument();
  });

  it('saves an edited caption through the mutation', async () => {
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    const textarea = screen.getByLabelText('posts.titleLabel');
    await user.clear(textarea);
    await user.type(textarea, 'New title');
    expect(screen.getByText('posts.editUnsavedChanges')).toBeInTheDocument();
    await user.type(screen.getByLabelText('posts.firstCommentLabel'), 'Link in bio');
    await user.click(screen.getByRole('button', { name: 'posts.save' }));

    const mutate = vi.mocked(useUpdateSlotMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
    expect(mutate).toHaveBeenCalledWith({ slotId: 'u1', title: 'New title' }, expect.anything());
    const success = await screen.findByTestId('edit-success');
    expect(success).toHaveTextContent('posts.editSavedSuccess');
    expect(success.className).toContain('published-success');
    expect(success.className).toContain('motion-reduce:animate-none');
  });

  it('cancels an edit without saving and restores the original caption', async () => {
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    const textarea = screen.getByLabelText('posts.titleLabel');
    await user.clear(textarea);
    await user.type(textarea, 'Discarded title');
    await user.click(screen.getByRole('button', { name: 'posts.cancel' }));

    const mutate = vi.mocked(useUpdateSlotMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('edit-success')).toBeNull();
    expect(screen.queryByLabelText('posts.titleLabel')).not.toBeInTheDocument();
    expect(screen.getByText('Upcoming topic')).toBeInTheDocument();

    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.getByLabelText('posts.titleLabel')).toHaveValue('Upcoming topic');
    expect(screen.getByLabelText('posts.descriptionLabel')).toHaveValue('Line one\nLine two with links');
    expect(screen.getByLabelText('posts.firstCommentLabel')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'posts.editDescription' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'posts.editFirstComment' })).toBeNull();
    expect(screen.queryByLabelText('posts.metricsTitle')).toBeNull();
  });

  it('shows each provider once, with publish links in the actions card', () => {
    mockQueries({
      slot: slotPayload({
        id: 'r1',
        status: 'published',
        publishedAt: '2020-01-01T10:05:00.000Z',
        publishLinks: [
          { provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc' },
          { provider: 'instagram', url: 'https://www.instagram.com/p/xyz/' },
          { provider: 'bluesky', url: 'https://bsky.app/profile/viva.bsky.social/post/1' },
          { provider: 'linkedin', url: 'https://www.linkedin.com/feed/update/urn:li:activity:1' },
        ],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    const hrefs = within(screen.getByLabelText('posts.actionsLabel')).getAllByRole('link', { name: 'posts.openOnProvider' }).map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual([
      'https://www.youtube.com/watch?v=abc',
      'https://www.instagram.com/p/xyz/',
      'https://bsky.app/profile/viva.bsky.social/post/1',
      'https://www.linkedin.com/feed/update/urn:li:activity:1',
    ]);
    expect(within(screen.getByLabelText('posts.actionsLabel')).getAllByRole('link')).toHaveLength(4);
    expect(mockT).toHaveBeenCalledWith('posts.openOnProvider', { provider: 'Instagram' });
    expect(mockT).toHaveBeenCalledWith('posts.openOnProvider', { provider: 'Bluesky' });
    expect(mockT).toHaveBeenCalledWith('posts.openOnProvider', { provider: 'LinkedIn' });
  });

  it('opens each published link in a new tab', () => {
    mockQueries({
      slot: slotPayload({
        id: 'r1',
        status: 'published',
        publishLinks: [{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc' }],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    const link = screen.getByRole('link', { name: 'posts.openOnProvider' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('shows the account notice while the slot is still publishing', () => {
    mockQueries({
      slot: slotPayload({
        id: 'u1',
        status: 'publishing',
        error: 'upload API reported failure',
        userNotices: [{
          provider: 'bluesky',
          accountId: 'b1',
          code: 'email_not_verified',
          requiresUser: true,
          notice: 'raw upstream must not render',
        }],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'u1' });
    render(<DetailPage />);

    expect(screen.getByRole('alert')).toHaveTextContent('posts.userNoticeEmail');
    expect(screen.queryByText('upload API reported failure')).not.toBeInTheDocument();
    expect(screen.queryByText('raw upstream must not render')).not.toBeInTheDocument();
  });

  it('shows no publish link when the post is not published yet', () => {
    mockQueries({ slot: slotPayload({ id: 'u1', status: 'ready' }) });
    vi.mocked(useParams).mockReturnValue({ id: 'u1' });
    render(<DetailPage />);

    expect(screen.queryAllByRole('link', { name: 'posts.openOnProvider' })).toHaveLength(0);
    expect(screen.queryByLabelText('posts.actionsLabel')).toBeNull();
  });

  it('shows no publish link when no link was recorded', () => {
    mockQueries({
      slot: slotPayload({ id: 'r1', status: 'published', publishLinks: [] }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    expect(screen.queryAllByRole('link', { name: 'posts.openOnProvider' })).toHaveLength(0);
    expect(screen.queryByLabelText('posts.actionsLabel')).toBeNull();
  });

  it('embeds the published image post when its file is gone', () => {
    mockQueries({
      slot: slotPayload({
        id: 'r1',
        status: 'published',
        media: { kind: 'image', url: null, contentType: 'image/jpeg' },
        publishLinks: [{ provider: 'instagram', url: 'https://www.instagram.com/p/Cabc123/' }],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    expect(screen.getByTitle('posts.publishedEmbedTitle')).toHaveAttribute(
      'src',
      'https://www.instagram.com/p/Cabc123/embed/',
    );
  });

  it('keeps the local upload player instead of the embed while the file still exists', async () => {
    mockQueries({
      slot: slotPayload({
        id: 'u1',
        status: 'awaiting_approval',
        media: { kind: 'upload', url: 'https://signed.test/clip.mp4', contentType: 'video/mp4' },
        publishLinks: [{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'u1' });
    const user = userEvent.setup();
    const { container } = render(<DetailPage />);

    await user.click(screen.getByRole('button', { name: 'posts.playVideo' }));
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://signed.test/clip.mp4');
    expect(screen.queryByTitle('posts.publishedEmbedTitle')).not.toBeInTheDocument();
  });

  it('shows the thumbnail facade first for a published post and embeds on click', async () => {
    mockQueries({
      slot: slotPayload({
        id: 'r1',
        status: 'published',
        publishLinks: [{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    const user = userEvent.setup();
    render(<DetailPage />);

    expect(screen.getByRole('img', { name: 'posts.postThumbnailTitle' })).toHaveAttribute(
      'src',
      expect.stringContaining('i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'),
    );
    expect(screen.queryByTitle('posts.publishedEmbedTitle')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'posts.playVideo' }));
    expect(screen.getByTitle('posts.publishedEmbedTitle')).toHaveAttribute(
      'src',
      'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1',
    );
  });

  it('plays the retained video of a failed slot, using its custom thumbnail as the cover', async () => {
    mockQueries({
      slot: slotPayload({
        id: 'r2',
        status: 'failed',
        error: 'Upload failed',
        media: { kind: 'upload', url: 'https://signed.test/failed.mp4', contentType: 'video/mp4' },
        customThumbnailUrl: 'https://signed.test/thumb.jpg',
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const user = userEvent.setup();
    const { container } = render(<DetailPage />);

    expect(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle' })).toHaveAttribute(
      'src',
      'https://signed.test/thumb.jpg',
    );
    expect(container.querySelector('video')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'posts.playVideo' }));
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://signed.test/failed.mp4');
    expect(screen.queryByTitle('posts.publishedEmbedTitle')).not.toBeInTheDocument();
  });

  it('shows the custom thumbnail cover, never the embed, for a failed slot whose media expired', () => {
    mockQueries({
      slot: slotPayload({
        id: 'r2',
        status: 'failed',
        error: 'Media gone',
        retry: 'media_expired',
        media: { kind: 'upload', url: null, contentType: 'video/mp4' },
        customThumbnailUrl: 'https://signed.test/thumb.jpg',
        publishLinks: [{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const { container } = render(<DetailPage />);

    expect(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle' })).toHaveAttribute(
      'src',
      'https://signed.test/thumb.jpg',
    );
    expect(screen.queryByRole('button', { name: 'posts.playVideo' })).not.toBeInTheDocument();
    expect(container.querySelector('video')).not.toBeInTheDocument();
    expect(screen.queryByTitle('posts.publishedEmbedTitle')).not.toBeInTheDocument();
  });

  it('shows the neutral media-unavailable panel for a failed slot with neither media url nor thumbnail', () => {
    mockQueries({
      slot: slotPayload({
        id: 'r2',
        status: 'failed',
        error: 'Media gone',
        media: { kind: 'upload', url: null, contentType: 'video/mp4' },
        customThumbnailUrl: null,
        publishLinks: [{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    render(<DetailPage />);

    expect(screen.getByLabelText('media-unavailable')).toBeInTheDocument();
    expect(screen.queryByTitle('posts.publishedEmbedTitle')).not.toBeInTheDocument();
  });

  it('shows the error and allows deleting a failed slot after confirmation', async () => {
    mockQueries({ slot: FAILED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const user = userEvent.setup();
    render(<DetailPage />);

    expect(screen.getByText('Upload failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'posts.delete' }));
    await user.click(screen.getByRole('button', { name: 'posts.deleteConfirm' }));

    const mutate = vi.mocked(useDeleteSlotMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
    expect(mutate).toHaveBeenCalledWith('r2', expect.anything());
  });

  it('keeps the post and shows the network refusal the delete route returned', () => {
    mockQueries({ slot: slotPayload({ id: 'r2', status: 'ready' }) });
    vi.mocked(useDeleteSlotMutation).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn().mockResolvedValue(undefined),
      isPending: false,
      isError: true,
      error: new HttpStatusError(
        'The scheduled post is still live on Facebook (Facebook is down), so this post was not deleted. Remove it on Facebook or try again.',
        409,
      ),
    } as never);
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    render(<DetailPage />);

    expect(screen.getByText(/still live on Facebook \(Facebook is down\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'posts.delete' })).toBeInTheDocument();
  });

  it('offers Try again on an unchanged failed slot and disables Delete while a retry runs', () => {
    mockIsMutating.mockReturnValue(1);
    mockQueries({ slot: FAILED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    render(<DetailPage />);

    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'posts.delete' })).toBeDisabled();
  });

  it('swaps Save for Try again in the title editor once a failed title changes, then saves and retries', async () => {
    mockQueries({ slot: FAILED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.queryByRole('button', { name: 'posts.save' })).toBeNull();
    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeEnabled();

    const textarea = screen.getByLabelText('posts.titleLabel');
    await user.clear(textarea);
    await user.type(textarea, 'Fixed title');
    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /posts\.retryButton/ }));

    const mutate = vi.mocked(useUpdateSlotMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
    expect(mutate).toHaveBeenCalledWith({ slotId: 'r2', title: 'Fixed title' }, expect.anything());
    expect(retrySlotState.mutate).toHaveBeenCalledWith('r2', expect.anything());
  });

  it('swaps Save for Try again in the first-comment editor and saves an edited comment before retrying', async () => {
    mockQueries({ slot: slotPayload({ id: 'r2', status: 'failed', title: 'Failed topic', error: 'Upload failed', retry: 'available', firstComment: 'Old comment' }) });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.queryByRole('button', { name: 'posts.save' })).toBeNull();
    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeEnabled();
    const textarea = screen.getByDisplayValue('Old comment');
    await user.clear(textarea);
    await user.type(textarea, 'Fixed comment');
    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /posts\.retryButton/ }));

    const mutate = vi.mocked(useUpdateFirstCommentMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
    expect(mutate).toHaveBeenCalledWith({ slotId: 'r2', firstComment: 'Fixed comment' }, expect.anything());
    expect(retrySlotState.mutate).toHaveBeenCalledWith('r2', expect.anything());
  });

  it('offers replace media when the failure left expired media', () => {
    mockQueries({
      slot: slotPayload({
        id: 'r2',
        status: 'failed',
        title: 'Failed topic',
        error: 'Media gone',
        retry: 'media_expired',
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    render(<DetailPage />);

    expect(screen.getByTestId('detail-replace-media')).toBeInTheDocument();
    expect(screen.queryByTestId('detail-retry')).not.toBeInTheDocument();
  });

  it('lets a failed slot edit title, description and first comment in one editor', async () => {
    mockQueries({ slot: FAILED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const user = userEvent.setup();
    render(<DetailPage />);

    expect(screen.queryByRole('button', { name: 'posts.editDescription' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'posts.editFirstComment' })).toBeNull();
    expect(screen.queryByLabelText('posts.metricsTitle')).toBeNull();
    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.getByLabelText('posts.titleLabel')).toBeInTheDocument();
    expect(screen.getByLabelText('posts.descriptionLabel')).toBeInTheDocument();
    expect(screen.getByLabelText('posts.firstCommentLabel')).toBeInTheDocument();
  });

  it('marks the exact field that made a failed post fail and blocks retry until it is fixed', async () => {
    mockQueries({
      slot: slotPayload({
        id: 'r2',
        status: 'failed',
        title: 'Failed topic',
        description: null,
        error: 'slot has no video description: the agent must send one',
        retry: 'available',
        firstComment: 'Old comment',
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.getByText('posts.editFailedDescriptionEmpty')).toBeInTheDocument();
    const description = screen.getByLabelText('posts.descriptionLabel');
    expect(description).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('posts.editDescriptionFailedCause')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeDisabled();

    await user.type(description, 'Now there is a description');
    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /posts\.retryButton/ }));

    const mutate = vi.mocked(useUpdateSlotMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
    expect(mutate).toHaveBeenCalledWith({ slotId: 'r2', description: 'Now there is a description' }, expect.anything());
    expect(retrySlotState.mutate).toHaveBeenCalledWith('r2', expect.anything());
  });

  it('opens the title editor when the failure banner asks to edit the post', () => {
    mockQueries({ slot: FAILED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    render(<DetailPage />);

    act(() => {
      document.dispatchEvent(new CustomEvent('post:edit-request'));
    });

    expect(screen.getByRole('textbox', { name: 'posts.titleLabel' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'posts.descriptionLabel' })).toBeInTheDocument();
  });

  it('redirects back to /posts after a successful deletion', async () => {
    mockQueries({ slot: FAILED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByRole('button', { name: 'posts.delete' }));
    await user.click(screen.getByRole('button', { name: 'posts.deleteConfirm' }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/posts'));
  });

  it('surfaces the mutation error instead of navigating away', async () => {
    vi.mocked(useUpdateSlotMutation).mockReturnValue({
      mutate: vi.fn((_vars: unknown, options?: { onError?: () => void }) => options?.onError?.()),
      isPending: false,
      isError: false,
      error: null,
    } as never);
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    await user.type(screen.getByLabelText('posts.titleLabel'), ' changed');
    await user.type(screen.getByLabelText('posts.firstCommentLabel'), 'Link in bio');
    await user.click(screen.getByRole('button', { name: 'posts.save' }));

    expect(await screen.findByText('posts.editSaveError')).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('offers a visible header edit button and delete on a ready slot', async () => {
    mockQueries({
      slot: slotPayload({ id: 'r1', status: 'ready' }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    const user = userEvent.setup();
    render(<DetailPage />);

    expect(screen.getByTestId('detail-header-edit')).toHaveTextContent('posts.editShort');
    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.getByRole('textbox', { name: 'posts.titleLabel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'posts.delete' })).toBeInTheDocument();
  });

  it('lays out title, description and first comment under the media, rail cards on the side', () => {
    mockQueries({
      slot: slotPayload({ id: 'r1', status: 'published', publishedAt: '2020-01-01T10:05:00.000Z', firstComment: 'Link in bio' }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    const main = screen.getByTestId('detail-main-column');
    expect(main).toHaveTextContent('Upcoming topic');
    expect(main).toHaveTextContent('Line one');
    expect(main).toHaveTextContent('Link in bio');
    expect(screen.getByTestId('detail-rail')).toBeInTheDocument();
    expect(screen.queryByTestId('detail-header-edit')).not.toBeInTheDocument();
  });

  it('offers delete but no edit on an awaiting_approval slot', () => {
    mockQueries({
      slot: slotPayload({ id: 'a1', status: 'awaiting_approval' }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'a1' });
    render(<DetailPage />);

    expect(screen.queryByTestId('detail-header-edit')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'posts.delete' })).toBeInTheDocument();
  });

  it('approves an awaiting_approval slot from the detail page', async () => {
    mockQueries({
      slot: slotPayload({ id: 'a1', status: 'awaiting_approval' }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'a1' });
    const user = userEvent.setup();
    render(<DetailPage />);

    expect(screen.getByRole('region', { name: 'posts.approvalTitle' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'posts.approvalApprove' }));

    const mutate = vi.mocked(useApproveSlotMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
    expect(mutate).toHaveBeenCalledWith('a1');
  });

  it('shows no approve action on a slot that is not awaiting approval', () => {
    render(<DetailPage />);

    expect(screen.queryByRole('region', { name: 'posts.approvalTitle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'posts.approvalApprove' })).not.toBeInTheDocument();
  });

  it('disables approve and explains the expired time on a past awaiting_approval slot', () => {
    mockQueries({
      slot: slotPayload({ id: 'a1', status: 'awaiting_approval', slotAt: '2020-01-01T10:00:00.000Z' }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'a1' });
    render(<DetailPage />);

    expect(screen.getByTestId('detail-approval-expired')).toHaveTextContent('posts.approvalExpired');
    expect(screen.getByRole('button', { name: 'posts.approvalApprove' })).toBeDisabled();
  });

  it('keeps a past ASAP hold approvable from the detail page', () => {
    mockQueries({
      slot: slotPayload(
        { id: 'a1', status: 'awaiting_approval', slotAt: '2020-01-01T10:00:00.000Z' },
        { schedule: { ...SLOT_SCHEDULE, publishMode: 'asap' } },
      ),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'a1' });
    render(<DetailPage />);

    expect(screen.queryByTestId('detail-approval-expired')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'posts.approvalApprove' })).toBeEnabled();
  });

  it('does not offer reschedule on a failed slot whose media expired', () => {
    mockQueries({
      slot: slotPayload({ id: 'r2', status: 'failed', retry: 'media_expired' }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    render(<DetailPage />);

    expect(screen.queryByRole('button', { name: 'posts.reschedule' })).toBeNull();
  });

  it('does not offer reschedule on an expired slot whose media is gone', () => {
    mockQueries({ slot: slotPayload({ id: 'r2', status: 'expired', retry: 'media_expired' }) });
    vi.mocked(useParams).mockReturnValue({ id: 'r2' });
    render(<DetailPage />);

    expect(screen.queryByRole('button', { name: 'posts.reschedule' })).toBeNull();
  });

  it('prefills the reschedule input with the slot time in the schedule timezone', async () => {
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByRole('button', { name: 'posts.reschedule' }));
    expect(screen.getByLabelText('posts.reschedule')).toHaveValue('2030-06-01T11:00');
  });

  it('saves a reschedule through the mutation', async () => {
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByRole('button', { name: 'posts.reschedule' }));
    const input = screen.getByLabelText('posts.reschedule');
    fireEvent.change(input, { target: { value: '2030-06-02T12:00' } });
    await user.click(screen.getByRole('button', { name: 'posts.save' }));

    const mutate = vi.mocked(useRescheduleSlotMutation).mock.results[0].value.mutate as ReturnType<
      typeof vi.fn
    >;
    expect(mutate).toHaveBeenCalledWith(
      { slotId: 'u1', slotAt: '2030-06-02T11:00:00.000Z' },
      expect.anything(),
    );
  });

  it('shows no reschedule for an ASAP slot', () => {
    mockQueries({
      slot: slotPayload({}, { schedule: { ...SLOT_SCHEDULE, publishMode: 'asap' } }),
    });
    render(<DetailPage />);

    expect(screen.queryByRole('button', { name: 'posts.reschedule' })).not.toBeInTheDocument();
  });

  it('reopens the reschedule editor with the error when the save fails', async () => {
    vi.mocked(useRescheduleSlotMutation).mockReturnValue({
      mutate: vi.fn((_variables: unknown, options?: { onError?: (error: Error) => void }) => {
        queueMicrotask(() => options?.onError?.(new Error('nope')));
      }),
      mutateAsync: vi.fn().mockRejectedValue(new Error('nope')),
      isPending: false,
      isError: false,
      error: null,
    } as never);
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByRole('button', { name: 'posts.reschedule' }));
    await user.click(screen.getByRole('button', { name: 'posts.save' }));

    expect(await screen.findByText('posts.rescheduleError')).toBeInTheDocument();
    expect(screen.getByLabelText('posts.reschedule')).toBeInTheDocument();
  });

  it('shows a not-found state with a way back when the post is not found', () => {
    mockQueries({ slot: null });
    vi.mocked(useParams).mockReturnValue({ id: 'unknown-id' });
    const { container } = render(<DetailPage />);

    expect(screen.getByText('posts.notFound')).toBeInTheDocument();
    expect(container.querySelector('p.font-mono')).toBeNull();
    expect(screen.getByRole('link', { name: 'posts.back' })).toHaveAttribute('href', '/posts');
  });

  it('shows a loading skeleton while the detail queries load', () => {
    mockQueries({ slotLoading: true });
    render(<DetailPage />);

    expect(document.querySelector('[data-boneyard="post-detail"]')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('PostDetailPage — post identity', () => {
  const writeText = vi.fn();

  beforeEach(() => {
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
  });

  it('shows the post ID with a copy button that writes it to the clipboard', async () => {
    render(<DetailPage />);

    expect(screen.getByText('posts.postIdLabel')).toBeInTheDocument();
    expect(screen.getByText('u1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'posts.copyPostId' }));
    expect(writeText).toHaveBeenCalledWith('u1');
    expect(await screen.findByText('posts.copied')).toBeInTheDocument();
  });

  it('shows the scheduled date in the schedule timezone', () => {
    render(<DetailPage />);

    const section = screen.getByLabelText('posts.scheduleLabel');
    expect(section).toHaveTextContent('posts.scheduledForLabel');
    expect(section).toHaveTextContent('Jun');
    expect(section).toHaveTextContent('11:00');
    expect(section).toHaveTextContent('(Europe/Lisbon)');
  });

  it('renders the scheduled date in Portuguese when the locale is pt', () => {
    vi.mocked(useI18n).mockReturnValue({ t: (key: string) => key, locale: 'pt', setLocale: vi.fn() });
    render(<DetailPage />);

    const section = screen.getByLabelText('posts.scheduleLabel');
    expect(section).toHaveTextContent(/jun/i);
    expect(section).not.toHaveTextContent('Jun');
  });

  it('shows the published date in the schedule timezone for published posts', () => {
    mockQueries({ slot: PUBLISHED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    const section = screen.getByLabelText('posts.scheduleLabel');
    expect(section).toHaveTextContent('posts.publishedOnLabel');
    expect(section).toHaveTextContent('10:05');
    expect(section).toHaveTextContent('(Europe/Lisbon)');
  });

  it('explains ASAP instead of a scheduled time for an unpublished asap post', () => {
    mockQueries({
      slot: {
        ...slotPayload({ status: 'ready' }),
        schedule: { ...SLOT_SCHEDULE, publishMode: 'asap' },
      },
    });
    render(<DetailPage />);

    const section = screen.getByLabelText('posts.scheduleLabel');
    expect(section).toHaveTextContent('posts.asapLabel');
    expect(section).toHaveTextContent('posts.asapHint');
    expect(section).not.toHaveTextContent('posts.scheduledForLabel');
  });

  it('still shows the published date for an asap post once published', () => {
    mockQueries({
      slot: {
        ...PUBLISHED_PAYLOAD,
        schedule: { ...SLOT_SCHEDULE, publishMode: 'asap' },
      },
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    const section = screen.getByLabelText('posts.scheduleLabel');
    expect(section).toHaveTextContent('posts.publishedOnLabel');
    expect(section).not.toHaveTextContent('posts.asapHint');
  });

  it('falls back to the viewer timezone on a garbage schedule timezone and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockQueries({
        slot: {
          ...slotPayload(),
          schedule: { ...SLOT_SCHEDULE, timezone: 'Not/AZone' },
        },
      });
      render(<DetailPage />);

      const section = screen.getByLabelText('posts.scheduleLabel');
      expect(section).toHaveTextContent('posts.scheduledForLabel');
      expect(section).toHaveTextContent('(Not/AZone)');
      expect(warn).toHaveBeenCalledWith('Ignoring invalid schedule timezone: Not/AZone');
    } finally {
      warn.mockRestore();
    }
  });

  it('lists the target accounts by name', () => {
    render(<DetailPage />);

    expect(screen.getByText('posts.accountLabel')).toBeInTheDocument();
    expect(screen.getByText('Europa Na Estrada')).toBeInTheDocument();
  });

  it('restarts the copied-indicator window on rapid clicks instead of extending it', async () => {
    vi.useFakeTimers();
    try {
      render(<DetailPage />);

      const button = screen.getByRole('button', { name: 'posts.copyPostId' });
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByText('posts.copied')).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      await act(async () => {
        fireEvent.click(button);
      });

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByText('posts.copied')).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByText('posts.copied')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

});

describe('PostDetailPage — status badge', () => {
  it.each([
    ['ready', 'posts.statusScheduled', 'bg-warning-soft'],
    ['publishing', 'posts.statusPublishing', 'bg-info-soft'],
    ['published', 'posts.statusPublished', 'bg-success-soft'],
    ['failed', 'posts.statusFailed', 'bg-destructive-soft'],
    ['expired', 'posts.statusExpired', 'bg-line'],
  ] as const)('labels a %s slot with %s', (status, label, style) => {
    mockQueries({ slot: slotPayload({ id: 'u1', status }) });
    vi.mocked(useParams).mockReturnValue({ id: 'u1' });
    render(<DetailPage />);

    const badge = screen.getAllByText(label)[0];
    expect(badge.className).toContain(style);
  });

  it('calls a scheduled post Agendado/Scheduled, never Pronto/Ready', () => {
    expect(ptDictionary.posts.statusScheduled).toBe('Agendado');
    expect(enDictionary.posts.statusScheduled).toBe('Scheduled');
    expect(ptDictionary.posts.statusPublished).toBe('Publicado');
  });

  it('celebrates only the transition into published, then settles', () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<DetailPage />);
      expect(screen.queryByTestId('published-success')).toBeNull();
      mockQueries({ slot: slotPayload({ id: 'u1', status: 'published', publishedAt: '2030-06-01T10:05:00.000Z' }) });
      rerender(<DetailPage />);
      const success = screen.getByTestId('published-success');
      expect(success.className).toContain('published-success');
      expect(success.className).toContain('motion-reduce:animate-none');
      act(() => { vi.advanceTimersByTime(2600); });
      expect(screen.queryByTestId('published-success')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('does not celebrate a post that was already published on open', () => {
    mockQueries({ slot: slotPayload({ id: 'u1', status: 'published', publishedAt: '2030-06-01T10:05:00.000Z' }) });
    render(<DetailPage />);
    expect(screen.queryByTestId('published-success')).toBeNull();
  });

});

describe('PostDetailPage — first comment', () => {
  function updateMutate(): ReturnType<typeof vi.fn> {
    return vi.mocked(useUpdateFirstCommentMutation).mock.results[0].value.mutate as ReturnType<typeof vi.fn>;
  }

  it('offers the first comment next to the caption of a ready slot, with the networks that take it', async () => {
    const user = userEvent.setup();
    render(<DetailPage />);

    expect(screen.getByText('posts.firstCommentNone')).toBeInTheDocument();
    await user.click(screen.getByTestId('detail-header-edit'));
    expect(screen.getByRole('textbox', { name: 'posts.firstCommentLabel' })).toHaveValue('');
    expect(mockT).toHaveBeenCalledWith('posts.firstCommentHint', {
      networks: 'YouTube, Instagram, Bluesky, LinkedIn, Threads, Telegram',
      max: 1000,
    });
  });

  it('saves the trimmed first comment through its own mutation', async () => {
    const user = userEvent.setup();
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    await user.type(screen.getByRole('textbox', { name: 'posts.firstCommentLabel' }), '  Link in bio ');
    await user.click(screen.getAllByRole('button', { name: 'posts.save' })[0]);

    expect(updateMutate()).toHaveBeenCalledWith({ slotId: 'u1', firstComment: 'Link in bio' }, expect.anything());
  });

  it('refuses to clear the first comment on a comment-provider slot', async () => {
    const user = userEvent.setup();
    mockQueries({ slot: slotPayload({ firstComment: 'Old comment' }) });
    render(<DetailPage />);

    expect(screen.getByText('Old comment')).toBeInTheDocument();
    await user.click(screen.getByTestId('detail-header-edit'));
    await user.clear(screen.getByRole('textbox', { name: 'posts.firstCommentLabel' }));

    expect(screen.getAllByRole('button', { name: 'posts.save' })[0]).toBeDisabled();
    expect(screen.getByText('posts.firstCommentRequired')).toBeInTheDocument();
    expect(updateMutate()).not.toHaveBeenCalled();
  });

  it('clears the first comment on a slot with no comment provider', async () => {
    const user = userEvent.setup();
    mockQueries({
      slot: slotPayload({ firstComment: 'Old comment' }, { schedule: { ...SLOT_SCHEDULE, providers: ['pinterest'] } }),
    });
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    await user.clear(screen.getByRole('textbox', { name: 'posts.firstCommentLabel' }));
    await user.click(screen.getAllByRole('button', { name: 'posts.save' })[0]);

    expect(updateMutate()).toHaveBeenCalledWith({ slotId: 'u1', firstComment: null }, expect.anything());
  });

  it('shows the save error and keeps the editor open when the mutation fails', async () => {
    const user = userEvent.setup();
    vi.mocked(useUpdateFirstCommentMutation).mockReturnValue({
      mutate: vi.fn((_vars: unknown, options?: { onError?: () => void }) => options?.onError?.()),
      isPending: false,
      isError: false,
      error: null,
    } as never);
    render(<DetailPage />);

    await user.click(screen.getByTestId('detail-header-edit'));
    await user.type(screen.getByRole('textbox', { name: 'posts.firstCommentLabel' }), 'Link in bio');
    await user.click(screen.getByRole('button', { name: 'posts.save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('posts.editSaveError');
    expect(screen.getByRole('textbox', { name: 'posts.firstCommentLabel' })).toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
  });

  it('shows the comment read-only, without an edit button, once the slot is published', () => {
    mockQueries({ slot: slotPayload({ id: 'r1', status: 'published', firstComment: 'Link in bio' }) });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    expect(screen.getByText('Link in bio')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'posts.editFirstComment' })).not.toBeInTheDocument();
  });

  it('shows the first comment section on a published slot without one', () => {
    mockQueries({ slot: slotPayload({ id: 'r1', status: 'published', firstComment: null }) });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    expect(screen.getByText('posts.firstCommentNone')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'posts.editFirstComment' })).not.toBeInTheDocument();
  });

  it('renders each comment warning amber with its own message and provider', () => {
    mockQueries({
      slot: slotPayload({
        id: 'r1',
        status: 'published',
        firstComment: 'Link in bio',
        commentWarnings: [
          { provider: 'youtube', accountId: 'UC1', code: 'FIRST_COMMENT_RECONNECT_REQUIRED' },
          { provider: 'telegram', accountId: 'c1', code: 'FIRST_COMMENT_UNSUPPORTED_CHAT' },
          { provider: 'facebook', accountId: 'f1', code: 'FIRST_COMMENT_FAILED' },
          { provider: 'threads', accountId: 't1', code: 'FIRST_COMMENT_TOO_LONG' },
        ],
      }),
    });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    const { container } = render(<DetailPage />);

    const shown = [...container.querySelectorAll('[data-first-comment-warning]')];
    expect(shown.map((node) => node.getAttribute('data-first-comment-warning'))).toEqual([
      'FIRST_COMMENT_RECONNECT_REQUIRED',
      'FIRST_COMMENT_UNSUPPORTED_CHAT',
      'FIRST_COMMENT_FAILED',
      'FIRST_COMMENT_TOO_LONG',
    ]);
    for (const node of shown) {
      expect(node.className).toContain('bg-warning-soft');
      expect(node.className).not.toContain('destructive');
    }
    expect(mockT).toHaveBeenCalledWith('posts.commentWarningReconnect', { provider: 'YouTube' });
    expect(mockT).toHaveBeenCalledWith('posts.commentWarningUnsupportedChat', { provider: 'Telegram' });
  });
});

describe('PostDetailPage — script and metrics', () => {
  const METRIC_ENTRY = {
    postId: 'u1',
    personaId: 'p1',
    provider: 'youtube',
    accountId: 'ch1',
    externalId: 'vid-1',
    publishedAt: '2020-01-01T10:05:00.000Z',
    views: 1200,
    likes: 40,
    comments: 5,
    saves: 2,
    analyticsViews: null,
    engagedViews: null,
    stayedToWatchPct: null,
    averageViewDurationSeconds: null,
    averageViewPercentage: null,
    contentType: null,
    analyticsStatus: null,
    provisional: false,
    collected: true,
    collectedAt: '2020-01-02T10:00:00.000Z',
  };

  const publishedWithMetrics = (metrics: unknown) =>
    slotPayload({ status: 'published', publishedAt: '2020-01-01T10:05:00.000Z' }, { metrics });

  it('shows the linked script with a link to the scripts page', () => {
    mockQueries({
      slot: slotPayload({}, { script: { id: 'script-1', title: 'Script title', hook: 'Script hook', status: 'used' } }),
    });
    render(<DetailPage />);

    const section = screen.getByLabelText('posts.scriptTitle');
    expect(section).toHaveTextContent('Script title');
    expect(section).toHaveTextContent('Script hook');
    expect(screen.getByText('posts.scriptStatusUsed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'posts.scriptView' })).toHaveAttribute('href', '/posts/scripts');
  });

  it('shows no script section for a post that was not made from a script', () => {
    render(<DetailPage />);
    expect(screen.queryByLabelText('posts.scriptTitle')).not.toBeInTheDocument();
  });

  it('shows the published moment in the header', () => {
    mockQueries({ slot: PUBLISHED_PAYLOAD });
    vi.mocked(useParams).mockReturnValue({ id: 'r1' });
    render(<DetailPage />);

    expect(screen.getByText(/posts.publishedAtLabel/)).toBeInTheDocument();
  });

  it('shows the collection due date for a published post with no metrics', () => {
    mockQueries({
      slot: publishedWithMetrics([
        { window: '3d', entries: [] },
        { window: '7d', entries: [] },
        { window: '28d', entries: [] },
      ]),
    });
    render(<DetailPage />);

    expect(screen.getByLabelText('posts.metricsTitle')).toHaveTextContent('posts.metricsDue');
    expect(screen.getByLabelText('posts.metricsTitle')).not.toHaveTextContent('posts.metricsNotCollected');
  });

  it('renders the collected metrics per account with the window tabs', () => {
    mockQueries({
      slot: publishedWithMetrics([
        { window: '3d', entries: [METRIC_ENTRY] },
        { window: '7d', entries: [] },
        { window: '28d', entries: [] },
      ]),
    });
    render(<DetailPage />);

    const section = screen.getByLabelText('posts.metricsTitle');
    expect(section).toHaveTextContent('Europa Na Estrada');
    expect(section).toHaveTextContent('1.2K');
    expect(screen.getByRole('tab', { name: 'posts.metricsRange3d' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'posts.metricsRange7d' })).toHaveAttribute('aria-selected', 'false');
  });

  it('explains a missing YouTube analytics scope instead of showing nothing', () => {
    mockQueries({
      slot: publishedWithMetrics([
        { window: '3d', entries: [{ ...METRIC_ENTRY, analyticsStatus: 'scope_missing', collected: false }] },
        { window: '7d', entries: [] },
        { window: '28d', entries: [] },
      ]),
    });
    render(<DetailPage />);

    expect(screen.getByLabelText('posts.metricsTitle')).toHaveTextContent('posts.metricsScopeMissing');
  });
});
