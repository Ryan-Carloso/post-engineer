import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ScheduledSlot } from '@/lib/api';
import { HttpStatusError } from '@/lib/errors';


vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string | number>) =>
      vars === undefined ? key : `${key} ${JSON.stringify(vars)}`,
  }),
}));

const queueState = vi.hoisted(() => ({
  slots: [] as ScheduledSlot[],
  count: 0,
  isLoading: false,
  isError: false,
}));
vi.mock('@/lib/approval-queue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/approval-queue')>();
  return { ...actual, useApprovalQueue: () => queueState };
});

const approveMutate = vi.hoisted(() => vi.fn());
const rejectMutate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-approval', () => ({
  useApproveSlotMutation: () => ({ mutate: approveMutate, isPending: false, isError: false }),
  useRejectSlotMutation: () => ({ mutate: rejectMutate, isPending: false, isError: false }),
}));

const notifyMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/error-toast', () => ({
  useErrorToast: () => ({ notify: notifyMock }),
}));

vi.mock('../../reschedule-editor', () => ({
  RescheduleEditor: ({ slotId }: { slotId: string }) => <div data-testid="reschedule-editor">{slotId}</div>,
}));

vi.mock('@/lib/api-slot-reschedule', () => ({
  useRescheduleSlotMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

import { ReviewDeck } from '../review-deck';
import type { PostJoins } from '../../post-joins';

const FRESH_AT = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const EXPIRED_AT = new Date(Date.now() - 10 * 60 * 1000).toISOString();

function slot(partial: Partial<ScheduledSlot> = {}): ScheduledSlot {
  return {
    id: 'slot-1',
    scheduleId: 's1',
    slotAt: FRESH_AT,
    status: 'awaiting_approval',
    title: 'Held video',
    description: 'First caption',
    ...partial,
  };
}

const SCHEDULE = {
  id: 's1',
  personaId: 'p1',
  providers: ['youtube'],
  youtubeAccountIds: ['ch1'],
  instagramAccountIds: [],
  linkedinAccountIds: [],
  blueskyAccountIds: [],
  threadsAccountIds: [],
  facebookAccountIds: [],
  pinterestAccountIds: [],
  pinterestBoardId: null,
  threespeakAccountIds: [],
  rumbleAccountIds: [],
  fanvueAccountIds: [],
  telegramAccountIds: [],
  daysOfWeek: [1],
  startHour: 9,
  endHour: 17,
  postsPerDay: 1,
  timezone: 'UTC',
  active: true,
  publishMode: 'scheduled' as const,
};

const JOINS: PostJoins = {
  scheduleById: new Map([['s1', SCHEDULE]]),
  personaNameById: new Map([['p1', 'Viva Leve']]),
  personaPhotoById: new Map(),
  accountOptions: [{ id: 'ch1', provider: 'youtube', label: 'E2E Channel' }],
  isLoading: false,
  isError: false,
  accountsLoading: false,
  accountsError: false,
  refetch: () => {},
};

function renderDeck(joins: PostJoins = JOINS) {
  cleanup();
  return render(<ReviewDeck joins={joins} />);
}

describe('ReviewDeck', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    approveMutate.mockReset();
    rejectMutate.mockReset();
    notifyMock.mockReset();
    queueState.slots = [];
    queueState.count = 0;
    queueState.isLoading = false;
    queueState.isError = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the first card with progress and the decision controls', () => {
    queueState.slots = [slot(), slot({ id: 'slot-2', title: 'Second' })];
    queueState.count = 2;
    renderDeck();

    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-1');
    expect(screen.getByTestId('review-progress')).toHaveTextContent('posts.reviewProgress {"current":1,"total":2}');
    expect(screen.getByTestId('review-approve')).toBeEnabled();
    expect(screen.getByTestId('review-reject')).toBeEnabled();
  });

  it('stages an approval for five seconds before sending it', () => {
    queueState.slots = [slot(), slot({ id: 'slot-2' })];
    queueState.count = 2;
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));

    expect(approveMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('review-undo-toast')).toHaveTextContent(
      'posts.reviewStagedApprove {"seconds":5}',
    );
    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-2');

    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(approveMutate).toHaveBeenCalledWith('slot-1', expect.anything());
  });

  it('sends a rejection after the undo window', () => {
    queueState.slots = [slot(), slot({ id: 'slot-2' })];
    queueState.count = 2;
    renderDeck();

    fireEvent.click(screen.getByTestId('review-reject'));

    expect(rejectMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('review-undo-toast')).toHaveTextContent(
      'posts.reviewStagedReject {"seconds":5}',
    );

    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(rejectMutate).toHaveBeenCalledWith('slot-1', expect.anything());
  });

  it('undoes a staged decision and brings the card back without sending it', () => {
    queueState.slots = [slot(), slot({ id: 'slot-2' })];
    queueState.count = 2;
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));
    fireEvent.click(screen.getByTestId('review-undo'));

    expect(screen.queryByTestId('review-undo-toast')).not.toBeInTheDocument();
    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-1');

    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(approveMutate).not.toHaveBeenCalled();
  });

  it('keeps a staged decision hidden from the deck while it waits', () => {
    queueState.slots = [slot(), slot({ id: 'slot-2', title: 'Second' })];
    queueState.count = 2;
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));

    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-2');
    expect(screen.getByTestId('review-progress')).toHaveTextContent(
      'posts.reviewProgress {"current":2,"total":2}',
    );
  });

  it('moves a skipped card behind the others', () => {
    queueState.slots = [slot(), slot({ id: 'slot-2', title: 'Second' })];
    queueState.count = 2;
    renderDeck();

    fireEvent.click(screen.getByTestId('review-skip'));

    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-2');
    expect(screen.getByTestId('review-progress')).toHaveTextContent('posts.reviewProgress {"current":1,"total":2}');
  });

  it('maps arrow keys to reject, approve and skip', () => {
    queueState.slots = [slot(), slot({ id: 'slot-2', title: 'Second' })];
    queueState.count = 2;
    renderDeck();

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('review-undo-toast')).toHaveTextContent('posts.reviewStagedReject');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText(/posts\.reviewStagedApprove/)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(rejectMutate).toHaveBeenCalledTimes(1);
    expect(approveMutate).toHaveBeenCalledTimes(1);
  });

  it('blocks approval of an expired scheduled slot and offers a reschedule', () => {
    queueState.slots = [slot({ slotAt: EXPIRED_AT })];
    queueState.count = 1;
    renderDeck();

    expect(screen.getByTestId('review-approve')).toBeDisabled();
    expect(screen.getByTestId('review-expired')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('review-reschedule'));

    expect(screen.getByTestId('reschedule-editor')).toHaveTextContent('slot-1');
  });

  it('shows the empty state when nothing awaits approval', () => {
    renderDeck();

    expect(screen.queryByTestId('review-card')).not.toBeInTheDocument();
    expect(screen.getByText('posts.reviewEmptyTitle')).toBeInTheDocument();
    expect(screen.getByTestId('review-back')).toHaveAttribute('href', '/posts');
  });

  it('shows the queue end state once every card was decided', () => {
    queueState.slots = [slot()];
    queueState.count = 1;
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));

    expect(screen.getByText('posts.reviewStackEnd')).toBeInTheDocument();
  });

  it('waits for account labels before showing the deck', () => {
    queueState.slots = [slot()];
    queueState.count = 1;
    renderDeck({ ...JOINS, accountsLoading: true });

    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('status', { name: 'posts.loadingPosts' })).toBeInTheDocument();
    expect(screen.queryByTestId('review-card')).toBeNull();
  });

  it('surfaces an accounts load error instead of an empty deck', () => {
    renderDeck({ ...JOINS, accountsError: true });

    expect(screen.getByText('posts.loadError')).toBeInTheDocument();
    expect(screen.queryByTestId('review-card')).toBeNull();
  });

  it('surfaces load errors instead of an empty deck', () => {
    queueState.isError = true;
    renderDeck();

    expect(screen.getByText('posts.loadError')).toBeInTheDocument();
    expect(screen.queryByTestId('review-card')).toBeNull();
  });

  function failMutation(mutate: typeof approveMutate, error: Error) {
    mutate.mockImplementation((_slotId: string, options?: { onError?: (failure: Error) => void }) => {
      options?.onError?.(error);
    });
  }

  const MEDIA_GONE_CODES = ['VIDEO_UPLOAD_CONSUMED', 'VIDEO_UPLOAD_NOT_FOUND', 'VIDEO_UPLOAD_FILE_MISSING'] as const;
  const RAW = 'RAW_SERVER_MESSAGE_SHOULD_NOT_RENDER';

  it.each(MEDIA_GONE_CODES)('shows the reject hint when the failed approve for %s is the active card', (code) => {
    queueState.slots = [slot({ id: 'slot-a' }), slot({ id: 'slot-b' })];
    queueState.count = 2;
    failMutation(approveMutate, new HttpStatusError(RAW, 409, code));
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));
    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-a');
    expect(screen.getByTestId('review-error').textContent).toBe('posts.reviewMediaGone');
    expect(screen.queryByText(RAW)).not.toBeInTheDocument();
  });

  it('notifies the error toast when a staged decision commit fails', () => {
    queueState.slots = [slot({ id: 'slot-a' }), slot({ id: 'slot-b' })];
    queueState.count = 2;
    const failure = new HttpStatusError('approve blew up', 409, 'SLOT_CONFLICT');
    failMutation(approveMutate, failure);
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));
    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledWith(failure);
  });

  it('shows the expired copy when the active card approve failed with SLOT_EXPIRED', () => {
    queueState.slots = [slot({ id: 'slot-a' })];
    queueState.count = 1;
    failMutation(approveMutate, new HttpStatusError(RAW, 409, 'SLOT_EXPIRED'));
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));
    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByTestId('review-error').textContent).toBe('posts.approvalExpired');
    expect(screen.queryByText(RAW)).not.toBeInTheDocument();
  });

  it.each([
    ['an unknown code', new HttpStatusError(RAW, 500, 'INTERNAL_ERROR')],
    ['no code', new HttpStatusError(RAW, 500)],
    ['a TypeError', new TypeError('Failed to fetch')],
  ])('shows the generic approve error when the active card fails with %s', (_name, error) => {
    queueState.slots = [slot({ id: 'slot-a' })];
    queueState.count = 1;
    failMutation(approveMutate, error);
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));
    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByTestId('review-error').textContent).toBe('posts.approvalApproveError');
    expect(screen.queryByText(RAW)).not.toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
  });

  it('keeps the generic review error when a rejection fails', () => {
    queueState.slots = [slot({ id: 'slot-a' })];
    queueState.count = 1;
    failMutation(rejectMutate, new HttpStatusError(RAW, 409, 'VIDEO_UPLOAD_CONSUMED'));
    renderDeck();

    fireEvent.click(screen.getByTestId('review-reject'));
    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-a');
    expect(screen.getByTestId('review-error').textContent).toBe('posts.reviewError');
  });

  it('does not show a later slot media-gone hint over the active card', () => {
    queueState.slots = [slot({ id: 'slot-a', title: 'A' }), slot({ id: 'slot-b', title: 'B' })];
    queueState.count = 2;
    failMutation(approveMutate, new HttpStatusError(RAW, 409, 'VIDEO_UPLOAD_CONSUMED'));
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));
    fireEvent.click(screen.getByTestId('review-approve'));
    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(approveMutate).toHaveBeenCalledWith('slot-a', expect.anything());
    expect(approveMutate).toHaveBeenCalledWith('slot-b', expect.anything());
    expect(screen.getByTestId('review-card')).toHaveAttribute('data-slot-id', 'slot-a');
    expect(screen.getByTestId('review-error').textContent).toBe('posts.reviewError');
  });

  it('clears the approve error when a new decision is staged', () => {
    queueState.slots = [slot({ id: 'slot-a' }), slot({ id: 'slot-b' })];
    queueState.count = 2;
    failMutation(approveMutate, new HttpStatusError(RAW, 409, 'VIDEO_UPLOAD_CONSUMED'));
    renderDeck();

    fireEvent.click(screen.getByTestId('review-approve'));
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByTestId('review-error').textContent).toBe('posts.reviewMediaGone');

    fireEvent.click(screen.getByTestId('review-approve'));

    expect(screen.queryByTestId('review-error')).not.toBeInTheDocument();
  });


  it('notes when the deck only shows part of a larger queue', () => {
    queueState.slots = [slot()];
    queueState.count = 240;
    renderDeck();

    expect(screen.getByTestId('review-truncated')).toHaveTextContent(
      'posts.reviewTruncated {"shown":1,"count":240}',
    );
  });
});
