import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ScheduledSlot } from '@/lib/api';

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

vi.mock('../../reschedule-editor', () => ({
  RescheduleEditor: ({ slotId }: { slotId: string }) => <div data-testid="reschedule-editor">{slotId}</div>,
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

  it('surfaces load errors instead of an empty deck', () => {
    queueState.isError = true;
    renderDeck();

    expect(screen.getByText('posts.loadError')).toBeInTheDocument();
    expect(screen.queryByTestId('review-card')).toBeNull();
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
