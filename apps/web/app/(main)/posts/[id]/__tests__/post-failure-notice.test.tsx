import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string | number>) => (vars === undefined ? key : `${key}:${JSON.stringify(vars)}`),
  }),
}));

const retryState = vi.hoisted(() => ({ isPending: false, isError: false, mutate: vi.fn() }));
vi.mock('@/lib/api-slot-retry', () => ({
  useRetrySlotMutation: () => retryState,
}));
const replaceState = vi.hoisted(() => ({ isPending: false, isError: false, mutate: vi.fn() }));
vi.mock('@/lib/api-replace-media', () => ({
  useReplaceSlotMediaMutation: () => replaceState,
}));
const uploadState = vi.hoisted(() => ({ upload: vi.fn(), contentType: null as string | null }));
vi.mock('@/lib/post-composer/request', () => ({
  uploadMediaFile: (...args: unknown[]) => uploadState.upload(...args),
}));
vi.mock('@/lib/post-composer/compose', () => ({
  resolveMediaContentType: () => uploadState.contentType,
}));

import { PostFailureNotice } from '../post-failure-notice';

describe('PostFailureNotice', () => {
  beforeEach(() => {
    retryState.isPending = false;
    retryState.isError = false;
    retryState.mutate.mockReset();
    replaceState.isPending = false;
    replaceState.isError = false;
    replaceState.mutate.mockReset();
    uploadState.upload.mockReset();
    uploadState.contentType = 'video/mp4';
  });

  it('offers no Try again on a failed post with a blank field until it is fixed, with the retention days', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="publish failed: Video tags are required"
        retry="available"
        title="A topic"
        description={null}
        firstComment="A comment"
        providers={['youtube']}
      />,
    );

    expect(screen.getByText('posts.cardFailedPermanent')).toBeInTheDocument();
    expect(screen.getByText('posts.retryKeptHint:{"days":7}')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /posts\.retryButton/ })).toBeNull();
    expect(screen.queryByTestId('detail-retry')).toBeNull();
    expect(screen.getByTestId('detail-edit-post')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /posts\.cardScheduleAgain/ })).toBeNull();
  });

  it('names every intended network and the missing media when no leg was attempted', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="scheduled video upload not found (upload: 37720013-6dd9-4246-90cf-6c7673b69f2b)"
        retry="media_expired"
        providerFailures={[]}
        userNotices={[]}
        publishLinks={[]}
        providers={['instagram', 'facebook', 'threads', 'bluesky', 'tumblr']}
      />,
    );

    expect(screen.getByText('posts.failureMediaMissing')).toBeInTheDocument();
    expect(
      screen.getByText('posts.failureNoNetworkAttempted:{"networks":"Instagram, Facebook, Threads, Bluesky, Tumblr"}'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/posts\.retryKeptHint/)).toBeNull();
    expect(screen.queryByTestId('detail-retry')).toBeNull();
    expect(screen.getByTestId('detail-replace-media')).toBeInTheDocument();
    const details = document.querySelector('[data-post-failure] details');
    expect(details).toHaveTextContent('scheduled video upload not found');
  });

  it('does not claim no network was attempted when a provider leg failed', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="publish failed"
        retry="available"
        providerFailures={[
          { provider: 'youtube', accountId: 'c1', code: 'upload_limit', status: 'failed', requiresUser: false },
        ]}
        publishLinks={[]}
        providers={['youtube']}
      />,
    );

    expect(screen.queryByText(/posts\.failureNoNetworkAttempted/)).toBeNull();
    expect(screen.queryByText('posts.failureMediaMissing')).toBeNull();
  });

  it('offers Try again without edits on a failed post whose fields are filled', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="publish failed after 1 attempts: all providers failed: youtube"
        retry="available"
        title="A topic"
        description="A description"
        firstComment="A comment"
        providers={['youtube']}
      />,
    );

    const retry = screen.getByTestId('detail-retry');
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    expect(retryState.mutate).toHaveBeenCalledWith('slot-1');
    expect(screen.getByTestId('detail-edit-post')).toBeInTheDocument();
  });

  it('disables the partial-publish Try again while the retry runs and shows a localized error when it fails', () => {
    retryState.isPending = true;
    retryState.isError = true;
    render(<PostFailureNotice slotId="slot-1" status="published" error={null} retry="available" />);

    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('posts.retryError');
  });

  it('renders the translated headline, the collapsed raw error and the schedule-again link once the media expired', () => {
    render(<PostFailureNotice slotId="slot-1" status="failed" error="LongCat job failed: torchrun exited 1" retry="media_expired" />);

    const block = document.querySelector('[data-post-failure]');
    expect(block).not.toBeNull();
    expect(screen.getByText('posts.cardFailedPermanent')).toBeInTheDocument();
    const details = block?.querySelector('details');
    expect(details).toHaveTextContent('LongCat job failed: torchrun exited 1');
    expect(screen.getByText('posts.failureMediaMissing')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /posts\.cardScheduleAgain/ })).toHaveAttribute('href', '/posts/new');
    expect(screen.queryByRole('button', { name: /posts\.retryButton/ })).toBeNull();
  });

  it('shows the classified provider failure in the page language and keeps the raw error in the details', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="publish failed after 3 attempts: all providers failed: youtube: YouTube upload session failed (HTTP 400: uploadLimitExceeded)"
        retry="available"
        providerFailures={[
          {
            provider: 'youtube',
            accountId: 'c1',
            code: 'upload_limit',
            status: 'failed',
            requiresUser: false,
            notice: 'YouTube did not publish because the account hit an upload or rate limit.',
          },
        ]}
      />,
    );

    expect(screen.getByText('posts.cardFailedPermanent')).toBeInTheDocument();
    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureUploadLimitDone:{"provider":"YouTube"}');
    const details = document.querySelector('[data-post-failure] details');
    expect(details).toHaveTextContent('uploadLimitExceeded');
    expect(screen.getByText('posts.cardDetails')).toBeInTheDocument();
  });

  it('localizes WordPress permission and API failures in the provider failure list', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="publish failed"
        retry="media_expired"
        providerFailures={[
          {
            provider: 'wordpress',
            accountId: 'site:1',
            code: 'permission_denied',
            status: 'failed',
            requiresUser: true,
            notice: 'raw permission notice',
            detail: 'rest_cannot_create token=secret',
          },
          {
            provider: 'wordpress',
            accountId: 'site:2',
            code: 'provider_unavailable',
            status: 'failed',
            requiresUser: true,
            notice: 'raw url notice',
          },
        ]}
      />,
    );

    const failures = screen.getAllByTestId('provider-failure');
    expect(failures[0]).toHaveTextContent('posts.failurePermissionDenied:{"provider":"WordPress"}');
    expect(failures[1]).toHaveTextContent('posts.failureProviderUnavailable:{"provider":"WordPress"}');
    const details = document.querySelector('[data-post-failure] details');
    expect(details).toHaveTextContent('WordPress: rest_cannot_create token=secret');
  });

  it('explains a Trial access refusal with its own text', () => {
    const failure = {
      provider: 'pinterest',
      accountId: 'p1',
      code: 'provider_app_trial',
      status: 'failed',
      requiresUser: true,
      notice: 'raw notice',
    } as const;
    render(<PostFailureNotice slotId="slot-1" status="failed" error="" retry="available" providerFailures={[failure]} />);
    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureAppTrial:{"provider":"Pinterest"}');
  });

  it('still tells the user a post failed when it has no error text, without an empty disclosure', () => {
    render(<PostFailureNotice slotId="slot-1" status="failed" error="" retry="available" />);

    expect(screen.getByText('posts.cardFailedPermanent')).toBeInTheDocument();
    expect(document.querySelector('[data-post-failure] details')).toBeNull();
  });

  it('tells the user an expired post expired and offers to edit it', () => {
    render(<PostFailureNotice slotId="slot-1" status="expired" error={null} retry="media_expired" />);

    expect(screen.getByText('posts.cardExpired')).toBeInTheDocument();
    expect(screen.getByTestId('detail-edit-post')).toBeInTheDocument();
  });

  it('flags a published post where some accounts failed and offers the retry', () => {
    render(<PostFailureNotice slotId="slot-1" status="published" error={null} retry="available" />);

    expect(screen.getByText('posts.retryPartial')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /posts\.retryButton/ })).toBeInTheDocument();
  });

  it('renders nothing about a failure for a fully published post or one that has not failed', () => {
    const { rerender } = render(<PostFailureNotice slotId="slot-1" status="published" error={null} retry={null} />);
    expect(document.querySelector('[data-post-failure]')).toBeNull();

    rerender(<PostFailureNotice slotId="slot-1" status="awaiting" error="stale engine text" retry={null} />);
    expect(document.querySelector('[data-post-failure]')).toBeNull();
    expect(screen.queryByText('stale engine text')).toBeNull();
  });

  it('renders a primary Edit post button for a failed post and asks the page to open its editors', () => {
    render(<PostFailureNotice slotId="slot-1" status="failed" error="publish failed" retry="available" />);

    const listener = vi.fn();
    document.addEventListener('post:edit-request', listener);
    try {
      const edit = screen.getByTestId('detail-edit-post');
      expect(edit).toHaveTextContent('posts.editPost');
      fireEvent.click(edit);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('post:edit-request', listener);
    }
  });

  it('renders the Edit post button for a failed post whose media expired', () => {
    render(<PostFailureNotice slotId="slot-1" status="failed" error={null} retry="media_expired" />);

    expect(screen.getByTestId('detail-edit-post')).toHaveTextContent('posts.editPost');
  });

  it('hides the Edit post button for a fully published post and for non-failed statuses', () => {
    const { rerender } = render(<PostFailureNotice slotId="slot-1" status="published" error={null} retry={null} />);
    expect(screen.queryByTestId('detail-edit-post')).toBeNull();

    for (const status of ['awaiting', 'scheduled', 'publishing', 'partial']) {
      rerender(<PostFailureNotice slotId="slot-1" status={status} error={null} retry={null} />);
      expect(screen.queryByTestId('detail-edit-post')).toBeNull();
    }
  });

  it('opens the editor in place without scrolling the page', () => {
    render(<PostFailureNotice slotId="slot-1" status="failed" error={null} retry="available" />);

    const editor = document.createElement('div');
    editor.id = 'post-editor';
    const scrollIntoView = vi.fn();
    editor.scrollIntoView = scrollIntoView;
    document.body.appendChild(editor);
    try {
      fireEvent.click(screen.getByTestId('detail-edit-post'));
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      editor.remove();
    }
  });

  it('renders the provider notice below the failure block', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="Upload failed"
        retry="media_expired"
        userNotices={[{ provider: 'youtube', accountId: 'a1', code: 'token_expired', notice: 'raw', requiresUser: true }]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('posts.userNoticeReconnect');
  });

  it('uploads the picked file and binds the new upload to the slot', async () => {
    uploadState.upload.mockResolvedValue({ uploadId: 'upload-1' });
    render(<PostFailureNotice slotId="slot-1" status="failed" error={null} retry="media_expired" />);

    const file = new File(['clip'], 'clip.mp4', { type: 'video/mp4' });
    fireEvent.change(screen.getByLabelText('posts.replaceMedia'), { target: { files: [file] } });

    await screen.findByRole('button', { name: /posts\.replaceMedia/ });
    expect(uploadState.upload).toHaveBeenCalledWith(file, 'video/mp4', expect.any(Function));
    await waitFor(() =>
      expect(replaceState.mutate).toHaveBeenCalledWith(
        { slotId: 'slot-1', uploadId: 'upload-1' },
        expect.anything(),
      ),
    );
  });

  it('never uploads a file whose type is not media', () => {
    uploadState.contentType = null;
    render(<PostFailureNotice slotId="slot-1" status="failed" error={null} retry="media_expired" />);

    const file = new File(['notes'], 'notes.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('posts.replaceMedia'), { target: { files: [file] } });

    expect(uploadState.upload).not.toHaveBeenCalled();
    expect(replaceState.mutate).not.toHaveBeenCalled();
    expect(screen.getByText('posts.replaceMediaError')).toBeInTheDocument();
  });

  it('explains a pending upload-limit retry while the slot is still publishing', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="publishing"
        error={null}
        retry={null}
        providerFailures={[
          { provider: 'youtube', accountId: 'c1', code: 'upload_limit', status: 'retrying', requiresUser: false, notice: 'raw english' },
        ]}
      />,
    );

    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureUploadLimit:{"provider":"YouTube"}');
    expect(screen.queryByText(/failureUploadLimitDone/)).toBeNull();
    expect(document.querySelector('[data-post-failure]')).toBeNull();
  });

  it('explains a parked RC quota retry with localized copy and the retry time', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="publishing"
        error={null}
        retry={null}
        providerFailures={[
          {
            provider: '3speak',
            accountId: 'projeto-europa',
            code: 'rc_quota',
            status: 'retrying',
            requiresUser: false,
            notice: 'raw english',
            nextRetryAt: '2026-12-26T12:00:00.000Z',
          },
        ]}
      />,
    );
    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureRcQuota:{"provider":"3Speak"}');
    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureRetryAt');
  });

  it('explains a finished RC quota failure with the done copy and no retry line', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="publish failed"
        retry="available"
        providerFailures={[
          {
            provider: '3speak',
            accountId: 'projeto-europa',
            code: 'rc_quota',
            status: 'failed',
            requiresUser: true,
            notice: 'raw english',
          },
        ]}
      />,
    );
    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureRcQuotaDone:{"provider":"3Speak"}');
    expect(screen.queryByText(/failureRcQuota:/)).toBeNull();
  });

  it('shows the scheduled retry time and a retry-now button on a parked publishing slot', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="publishing"
        error={null}
        retry="available"
        providerFailures={[
          {
            provider: '3speak',
            accountId: 'checkthefillings',
            code: 'retries_exhausted',
            status: 'retrying',
            requiresUser: false,
            notice: 'raw english',
            nextRetryAt: '2026-12-21T21:32:30.000Z',
          },
        ]}
      />,
    );

    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureRetryAt');
    fireEvent.click(screen.getByTestId('detail-retry-now'));
    expect(retryState.mutate).toHaveBeenCalledWith('slot-1');
  });

  it('uses the finished upload-limit copy when that account exhausted retries while the slot still publishes', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="publishing"
        error={null}
        retry={null}
        providerFailures={[
          { provider: 'youtube', accountId: 'c1', code: 'upload_limit', status: 'failed', requiresUser: false, notice: 'raw' },
        ]}
      />,
    );

    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureUploadLimitDone:{"provider":"YouTube"}');
  });

  it('uses the finished upload-limit copy for expired and partially published slots', () => {
    const failure = { provider: 'youtube', accountId: 'c1', code: 'upload_limit', status: 'failed' as const, requiresUser: false, notice: 'raw' };
    const { rerender } = render(
      <PostFailureNotice slotId="slot-1" status="expired" error={null} retry="media_expired" providerFailures={[failure]} />,
    );
    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureUploadLimitDone:{"provider":"YouTube"}');

    rerender(<PostFailureNotice slotId="slot-1" status="published" error={null} retry="available" providerFailures={[failure]} />);
    expect(screen.getByTestId('provider-failure')).toHaveTextContent('posts.failureUploadLimitDone:{"provider":"YouTube"}');
  });

  it('localizes a publish_unknown account notice instead of showing the raw English sentence', () => {
    const raw = 'Fanvue may already have published this video, but the publish record was lost.';
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error={null}
        retry="available"
        userNotices={[{ provider: 'fanvue', accountId: 'f1', code: 'publish_unknown', notice: raw, requiresUser: true }]}
        providerFailures={[
          { provider: 'fanvue', accountId: 'f1', code: 'publish_unknown', status: 'failed', requiresUser: true, notice: raw },
        ]}
      />,
    );

    expect(screen.getByText('posts.userNoticeUnknown:{"provider":"Fanvue"}')).toBeInTheDocument();
    expect(screen.queryByText(raw)).toBeNull();
  });

  it('localizes an unavailable endpoint failure and keeps its scrubbed detail in the disclosure', () => {
    const raw = 'Mastodon did not publish because its API address is unavailable.';
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error={null}
        retry="available"
        providerFailures={[
          {
            provider: 'mastodon',
            accountId: 'mastodon.social:1',
            code: 'endpoint_unavailable',
            status: 'failed',
            requiresUser: true,
            notice: raw,
            detail: 'HTTP 200 text/html from /api/v2/media',
          },
        ]}
      />,
    );
    expect(screen.getByTestId('provider-failure')).toHaveTextContent(
      'posts.failureEndpointUnavailable:{"provider":"Mastodon"}',
    );
    expect(screen.queryByText(raw)).toBeNull();
    const details = document.querySelector('[data-post-failure] details');
    expect(details).toHaveTextContent('HTTP 200 text/html from /api/v2/media');
  });

  it('uses the Tumblr label for upload-limit and publish_unknown notices', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="publishing"
        error={null}
        retry={null}
        providerFailures={[
          { provider: 'tumblr', accountId: 'blog-1', code: 'upload_limit', status: 'retrying', requiresUser: false, notice: 'raw' },
        ]}
      />,
    );
    expect(screen.getByTestId('provider-failure')).toHaveTextContent(
      'posts.failureUploadLimit:{"provider":"Tumblr"}',
    );
  });

  it.each(['awaiting', 'scheduled', 'publishing', 'partial', 'expired', 'published', 'failed'])(
    'renders the upload limit notice in the %s slot state',
    (status) => {
      let retry: 'available' | 'media_expired' | null = null;
      if (status === 'partial' || status === 'failed') retry = 'available';
      else if (status === 'expired') retry = 'media_expired';
      render(
        <PostFailureNotice
          slotId="slot-1"
          status={status}
          error={status === 'failed' ? 'publish failed' : null}
          retry={retry}
          providerFailures={[
            { provider: 'mastodon', accountId: 'mastodon.social:1', code: 'upload_limit', status: 'retrying', requiresUser: false, notice: 'raw' },
          ]}
        />,
      );
      expect(screen.getByTestId('provider-failure')).toHaveTextContent(
        'posts.failureUploadLimit:{"provider":"Mastodon"}',
      );
    },
  );

  it('hides the raw tumblr unknown notice behind the localized copy', () => {
    const raw = 'Tumblr may already have published this post, but the publish record was lost.';
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error={null}
        retry="available"
        userNotices={[{ provider: 'tumblr', accountId: 'blog-1', code: 'publish_unknown', notice: raw, requiresUser: true }]}
        providerFailures={[
          { provider: 'tumblr', accountId: 'blog-1', code: 'publish_unknown', status: 'failed', requiresUser: true, notice: raw },
        ]}
      />,
    );
    expect(screen.getByText('posts.userNoticeUnknown:{"provider":"Tumblr"}')).toBeInTheDocument();
    expect(screen.queryByText(raw)).toBeNull();
  });

  it('keeps the scrubbed detail of an account-action failure in the details disclosure', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error={null}
        retry="available"
        userNotices={[{ provider: 'youtube', accountId: 'c1', code: 'token_expired', notice: 'raw', requiresUser: true }]}
        providerFailures={[
          {
            provider: 'youtube',
            accountId: 'c1',
            code: 'token_expired',
            status: 'failed',
            requiresUser: true,
            notice: 'raw',
            detail: 'HTTP 401 invalid credentials',
          },
        ]}
      />,
    );

    expect(screen.getByText('posts.userNoticeReconnect:{"provider":"YouTube"}')).toBeInTheDocument();
    const details = document.querySelector('[data-post-failure] details');
    expect(details).toHaveTextContent('HTTP 401 invalid credentials');
  });

  it('translates every classified failure code and never leaks the raw English notice', () => {
    const cases: Array<[string, string]> = [
      ['content_rejected', 'posts.failureContentRejected:{"provider":"YouTube"}'],
      ['publish_rejected', 'posts.failureRejected:{"provider":"YouTube"}'],
      ['retries_exhausted', 'posts.failureRetriesExhausted:{"provider":"YouTube","attempts":3}'],
      ['publish_unknown', 'posts.failureUnknown:{"provider":"YouTube"}'],
      ['access_lapsed_removed', 'posts.failureAccessLapsedRemoved:{"provider":"YouTube"}'],
      ['access_lapsed_kept', 'posts.failureAccessLapsedKept:{"provider":"YouTube"}'],
      ['something_new', 'posts.failureUnknown:{"provider":"YouTube"}'],
    ];
    for (const [code, expected] of cases) {
      const { unmount } = render(
        <PostFailureNotice
          slotId="slot-1"
          status="failed"
          error={null}
          retry="available"
          providerFailures={[{ provider: 'youtube', accountId: 'c1', code, status: 'failed', requiresUser: true, notice: 'YouTube did not publish.' }]}
        />,
      );
      expect(screen.getByTestId('provider-failure')).toHaveTextContent(expected);
      expect(screen.queryByText('YouTube did not publish.')).toBeNull();
      unmount();
    }
  });

  it('shows a published-late note separately and dedups failures already in the account notices', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="published"
        error={null}
        retry={null}
        userNotices={[{ provider: 'youtube', accountId: 'c1', code: 'token_expired', notice: 'raw', requiresUser: true }]}
        providerFailures={[
          { provider: 'youtube', accountId: 'c1', code: 'published_late', status: 'published', requiresUser: false, notice: 'raw late' },
          { provider: 'youtube', accountId: 'c1', code: 'token_expired', status: 'failed', requiresUser: true, notice: 'raw dup' },
          { provider: 'bluesky', accountId: 'c2', code: 'content_rejected', status: 'failed', requiresUser: true, notice: 'raw', detail: 'bluesky detail' },
        ]}
      />,
    );

    expect(screen.getByTestId('published-late')).toHaveTextContent('posts.publishedLate:{"provider":"YouTube"}');
    const failures = screen.getAllByTestId('provider-failure');
    expect(failures).toHaveLength(1);
    expect(failures[0]).toHaveTextContent('posts.failureContentRejected:{"provider":"Bluesky"}');
  });

  it('joins the slot error and every failure detail in the collapsed details', () => {
    render(
      <PostFailureNotice
        slotId="slot-1"
        status="failed"
        error="slot error"
        retry="available"
        providerFailures={[
          { provider: 'youtube', accountId: 'c1', code: 'publish_rejected', status: 'failed', requiresUser: true, notice: 'raw', detail: 'first detail' },
          { provider: 'bluesky', accountId: 'c2', code: 'publish_rejected', status: 'failed', requiresUser: true, notice: 'raw', detail: '' },
          { provider: 'mastodon', accountId: 'c3', code: 'publish_rejected', status: 'failed', requiresUser: true, notice: 'raw', detail: 'second detail' },
        ]}
      />,
    );

    const details = document.querySelector('[data-post-failure] details code');
    expect(details?.textContent).toBe('slot error\n\nYouTube: first detail\n\nMastodon: second detail');
    expect(screen.getAllByTestId('provider-failure')).toHaveLength(3);
  });
});
