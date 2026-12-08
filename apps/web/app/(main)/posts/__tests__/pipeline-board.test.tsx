import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { PipelinePostView } from '@/lib/pipeline-client';

const mutateMock = vi.fn();
const moveState = { isPending: false, isError: false };

vi.mock('@/lib/pipeline-client', () => ({
  usePipelinePostsQuery: vi.fn(),
  usePipelineMoveMutation: vi.fn(() => ({ mutate: mutateMock, isPending: moveState.isPending, isError: moveState.isError })),
}));
vi.mock('@/lib/api', () => ({
  usePersonaListQuery: () => ({ data: [] }),
}));
vi.mock('@/components/ui/select', () => ({
  SelectField: () => <div data-testid="select-field" />,
}));
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) => <button {...props}>{children}</button>,
}));
vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = vi.fn(() => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() }));
  return { useI18n, I18nProvider };
});

import { PipelineBoard } from '../pipeline-board';
import { usePipelinePostsQuery } from '@/lib/pipeline-client';
import { useI18n } from '@/lib/i18n/provider';

function omitPostKeys(value: PipelinePostView, keys: Array<keyof PipelinePostView>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...value };
  for (const key of keys) delete copy[key as string];
  return copy;
}

function post(overrides: Partial<PipelinePostView> & { id: string }): PipelinePostView {
  return {
    title: 'Post',
    description: 'Post description',
    pipelineStatus: 'script_awaiting_approval',
    pipelineError: null,
    script: 'Hello script.',
    rejectedReason: null,
    slotAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    status: 'pending',
    personaId: '11111111-1111-4111-8111-111111111111',
    personaName: 'Persona',
    providers: ['youtube'],
    createdByKeyId: null,
    createdByKeyName: null,
    mediaKind: null,
    mediaRef: null,
    mediaUrl: null,
    thumbnailUploadId: null,
    thumbnailUrl: null,
    lastMovedByKeyName: null,
    ...overrides,
  };
}

function queryWith(posts: PipelinePostView[], isPending = false, isError = false): void {
  vi.mocked(usePipelinePostsQuery).mockReturnValue({
    data: { posts, truncated: false },
    isPending,
    isLoading: isPending,
    isError,
    refetch: vi.fn(),
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  moveState.isPending = false;
  moveState.isError = false;
});

describe('PipelineBoard', () => {
  it('shows a loading state instead of empty columns while the list loads', () => {
    queryWith([], true);
    render(<PipelineBoard />);
    expect(screen.getByTestId('pipeline-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('pipeline-board')).not.toBeInTheDocument();
  });

  it('shows the load error with a retry button', () => {
    queryWith([], false, true);
    render(<PipelineBoard />);
    expect(screen.getByText('posts.pipelineLoadError')).toBeInTheDocument();
    expect(screen.getByText('posts.pipelineRetryLoad')).toBeInTheDocument();
  });

  it('keeps each card rejection reason on its own card', () => {
    const first = post({ id: 'post-1', title: 'First script' });
    const second = post({ id: 'post-2', title: 'Second script' });
    queryWith([first, second]);
    render(<PipelineBoard />);

    const firstCard = screen.getByTestId('pipeline-card-post-1');
    const secondCard = screen.getByTestId('pipeline-card-post-2');
    fireEvent.change(within(firstCard).getByPlaceholderText('posts.rejectReason'), { target: { value: 'wrong angle' } });
    fireEvent.click(within(secondCard).getByText('posts.reject'));
    expect(mutateMock).toHaveBeenCalledWith({ id: 'post-2', status: 'rejected', reason: undefined });

    mutateMock.mockClear();
    fireEvent.click(within(firstCard).getByText('posts.reject'));
    expect(mutateMock).toHaveBeenCalledWith({ id: 'post-1', status: 'rejected', reason: 'wrong angle' });
  });

  it('approves a script without a publish time', () => {
    queryWith([post({ id: 'post-1' })]);
    render(<PipelineBoard />);
    fireEvent.click(within(screen.getByTestId('pipeline-card-post-1')).getByText('posts.approve'));
    expect(mutateMock).toHaveBeenCalledWith({ id: 'post-1', status: 'video_generating' });
  });

  it('approves a video with the picked publish time', () => {
    const video = post({ id: 'post-1', pipelineStatus: 'video_awaiting_approval', mediaKind: 'upload', mediaRef: 'upload-1' });
    queryWith([video]);
    render(<PipelineBoard />);
    const card = screen.getByTestId('pipeline-card-post-1');
    const input = within(card).getByTestId('pipeline-publish-at-post-1') as HTMLInputElement;
    expect(input.value).not.toBe('');
    fireEvent.change(input, { target: { value: '2030-06-01T10:00' } });
    fireEvent.click(within(card).getByText('posts.approve'));
    expect(mutateMock).toHaveBeenCalledWith({
      id: 'post-1',
      status: 'scheduled',
      publishAt: new Date('2030-06-01T10:00').toISOString(),
    });
  });

  it('disables video approval until a future publish time is picked', () => {
    const past = post({
      id: 'post-1',
      pipelineStatus: 'video_awaiting_approval',
      slotAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    queryWith([past]);
    render(<PipelineBoard />);
    const card = screen.getByTestId('pipeline-card-post-1');
    expect(within(card).getByText('posts.approve')).toBeDisabled();
    fireEvent.change(within(card).getByTestId('pipeline-publish-at-post-1'), { target: { value: '2030-06-01T10:00' } });
    expect(within(card).getByText('posts.approve')).toBeEnabled();
  });

  it('shows a video preview instead of the upload id', () => {
    const video = post({
      id: 'post-1',
      pipelineStatus: 'video_awaiting_approval',
      mediaKind: 'upload',
      mediaRef: 'upload-1',
      mediaUrl: 'https://example.invalid/video.mp4',
    });
    queryWith([video]);
    render(<PipelineBoard />);
    const preview = screen.getByTestId('pipeline-video-post-1') as HTMLVideoElement;
    expect(preview.tagName).toBe('VIDEO');
    expect(preview.getAttribute('src')).toBe('https://example.invalid/video.mp4');
    expect(screen.queryByText('upload-1')).not.toBeInTheDocument();
  });

  it('uses the thumbnail as the poster of the video preview', () => {
    queryWith([
      post({
        id: 'post-1',
        pipelineStatus: 'video_awaiting_approval',
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        mediaUrl: 'https://example.invalid/video.mp4',
        thumbnailUploadId: 'thumb-1',
        thumbnailUrl: 'https://example.invalid/thumb.jpg',
      }),
    ]);
    render(<PipelineBoard />);
    expect(screen.getByTestId('pipeline-video-post-1').getAttribute('poster')).toBe('https://example.invalid/thumb.jpg');
  });

  it('leaves the video preview without a poster when the post has no thumbnail', () => {
    queryWith([
      post({ id: 'post-1', pipelineStatus: 'video_awaiting_approval', mediaKind: 'upload', mediaRef: 'upload-1', mediaUrl: 'https://example.invalid/video.mp4' }),
    ]);
    render(<PipelineBoard />);
    expect(screen.getByTestId('pipeline-video-post-1').hasAttribute('poster')).toBe(false);
  });

  it('shows which key created and which key moved the post', () => {
    queryWith([post({ id: 'post-1', createdByKeyName: 'Agente', lastMovedByKeyName: 'Editor' })]);
    render(<PipelineBoard />);
    expect(screen.getByText('posts.pipelineKey', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('posts.pipelineMovedBy', { exact: false })).toBeInTheDocument();
  });

  it('renders no key or moved-by line when the post omits both key names', () => {
    const bare = omitPostKeys(post({ id: 'post-1', createdByKeyName: 'Agente', lastMovedByKeyName: 'Editor' }), [
      'createdByKeyName',
      'lastMovedByKeyName',
    ]);
    queryWith([bare as never]);
    render(<PipelineBoard />);
    expect(screen.queryByText('posts.pipelineKey', { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByText('posts.pipelineMovedBy', { exact: false })).not.toBeInTheDocument();
  });

  it('renders no video preview when the post omits its media url', () => {
    const bare = omitPostKeys(
      post({ id: 'post-1', pipelineStatus: 'video_awaiting_approval', mediaKind: 'upload', mediaRef: 'upload-1', mediaUrl: 'https://example.invalid/video.mp4' }),
      ['mediaUrl'],
    );
    queryWith([bare as never]);
    render(<PipelineBoard />);
    expect(screen.queryByTestId('pipeline-video-post-1')).not.toBeInTheDocument();
  });

  it('renders the slot time in the app locale, not the runtime default', () => {
    vi.mocked(useI18n).mockReturnValue({ t: (key: string) => key, locale: 'pt', setLocale: vi.fn() });
    try {
      queryWith([post({ id: 'post-1', slotAt: '2026-12-01T12:00:00.000Z' })]);
      render(<PipelineBoard />);
      const card = screen.getByTestId('pipeline-card-post-1');
      expect(card.textContent).toContain('01/12/2026');
      expect(card.textContent).not.toContain('12/1/2026');
    } finally {
      vi.mocked(useI18n).mockReturnValue({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() });
    }
  });
});
