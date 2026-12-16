import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ScheduledSlot } from '@/lib/api';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string) => key,
  }),
}));

vi.mock('../../reschedule-editor', () => ({
  RescheduleEditor: ({
    slotId,
    onDone,
    onCancel,
    onFailed,
    initialError = false,
  }: {
    slotId: string;
    onDone: () => void;
    onCancel: () => void;
    onFailed?: () => void;
    initialError?: boolean;
  }) => (
    <div data-testid="reschedule-editor" data-initial-error={String(initialError)}>
      {slotId}
      <button type="button" data-testid="editor-done" onClick={onDone}>
        done
      </button>
      <button type="button" data-testid="editor-cancel" onClick={onCancel}>
        cancel
      </button>
      <button type="button" data-testid="editor-failed" onClick={() => onFailed?.()}>
        failed
      </button>
    </div>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

import { ReviewCard } from '../review-card';

Element.prototype.setPointerCapture = () => {};
Element.prototype.releasePointerCapture = () => {};

const FRESH_AT = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const EXPIRED_AT = new Date(Date.now() - 10 * 60 * 1000).toISOString();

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

function renderCard(partial: Partial<ScheduledSlot> = {}, expired = false) {
  const onDecide = vi.fn();
  render(
    <ReviewCard
      slot={slot(partial)}
      schedule={SCHEDULE}
      personaName="Viva Leve"
      accounts={[
        { id: 'ch1', provider: 'youtube', label: 'E2E Channel' },
      ]}
      expired={expired}
      onDecide={onDecide}
    />,
  );
  return onDecide;
}

function drag(distance: number): void {
  const surface = screen.getByTestId('review-drag-surface');
  fireEvent.pointerDown(surface, { clientX: 200, pointerId: 1, button: 0, pointerType: 'touch' });
  fireEvent.pointerMove(surface, { clientX: 200 + distance, pointerId: 1 });
  fireEvent.pointerUp(surface, { clientX: 200 + distance, pointerId: 1 });
}

describe('ReviewCard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('renders the title, caption, persona and networks', () => {
    renderCard();

    expect(screen.getByRole('heading', { name: 'Held video' })).toBeInTheDocument();
    expect(screen.getByText('First caption')).toBeInTheDocument();
    expect(screen.getByText('Viva Leve')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'youtube' })).toBeInTheDocument();
  });

  it('renders an image preview from the signed url', () => {
    renderCard({ media: { kind: 'image', url: 'https://example.test/media.jpg', contentType: 'image/jpeg' } });

    expect(screen.getByRole('img', { name: 'Held video' })).toHaveAttribute('src', 'https://example.test/media.jpg');
  });

  it('renders a video preview for uploads', () => {
    renderCard({ media: { kind: 'upload', url: 'https://example.test/media.mp4', contentType: 'video/mp4' } });

    expect(screen.getByLabelText('posts.approvalMediaVideo')).toHaveAttribute('src', 'https://example.test/media.mp4');
  });

  it('falls back to the no-media placeholder', () => {
    renderCard();

    expect(screen.getByText('posts.reviewNoMedia')).toBeInTheDocument();
  });

  it('marks immediate posts and scheduled posts differently', () => {
    renderCard();
    expect(screen.getByText('posts.reviewScheduledBadge')).toBeInTheDocument();

    cleanup();
    render(
      <ReviewCard
        slot={slot()}
        schedule={{ ...SCHEDULE, publishMode: 'asap' }}
        personaName="Viva Leve"
        accounts={[]}
        expired={false}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getByText('posts.reviewAsapBadge')).toBeInTheDocument();
  });

  it('approves when the card is dragged right past the threshold', () => {
    const onDecide = renderCard();

    drag(160);
    act(() => {
      vi.advanceTimersByTime(160);
    });

    expect(onDecide).toHaveBeenCalledWith('approve');
  });

  it('rejects when the card is dragged left past the threshold', () => {
    const onDecide = renderCard();

    drag(-160);
    act(() => {
      vi.advanceTimersByTime(160);
    });

    expect(onDecide).toHaveBeenCalledWith('reject');
  });

  it('snaps back without a decision on a short drag', () => {
    const onDecide = renderCard();

    drag(40);
    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByTestId('review-card')).toBeInTheDocument();
  });

  it('explains an expired slot and opens the reschedule editor', () => {
    renderCard({ slotAt: EXPIRED_AT }, true);

    expect(screen.getByTestId('review-expired')).toHaveTextContent('posts.approvalExpired');
    fireEvent.click(screen.getByTestId('review-reschedule'));

    expect(screen.getByTestId('reschedule-editor')).toHaveTextContent('slot-1');
  });

  it('opens the expired reschedule editor without a save error', () => {
    renderCard({ slotAt: EXPIRED_AT }, true);
    fireEvent.click(screen.getByTestId('review-reschedule'));

    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'false');
  });

  it('closes the expired reschedule editor on done and reopens it clean', () => {
    renderCard({ slotAt: EXPIRED_AT }, true);
    fireEvent.click(screen.getByTestId('review-reschedule'));
    fireEvent.click(screen.getByTestId('editor-done'));

    expect(screen.queryByTestId('reschedule-editor')).not.toBeInTheDocument();
    expect(screen.getByTestId('review-reschedule')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('review-reschedule'));
    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'false');
  });

  it('closes the expired reschedule editor on cancel and reopens it clean', () => {
    renderCard({ slotAt: EXPIRED_AT }, true);
    fireEvent.click(screen.getByTestId('review-reschedule'));
    fireEvent.click(screen.getByTestId('editor-cancel'));

    expect(screen.queryByTestId('reschedule-editor')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('review-reschedule'));
    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'false');
  });

  it('keeps the expired editor open with the save error after a failed save', () => {
    renderCard({ slotAt: EXPIRED_AT }, true);
    fireEvent.click(screen.getByTestId('review-reschedule'));
    fireEvent.click(screen.getByTestId('editor-failed'));

    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'true');
  });

  it('does not show the expired block for an immediate post', () => {
    renderCard({ slotAt: EXPIRED_AT, scheduleId: 's1' }, false);

    expect(screen.queryByTestId('review-expired')).not.toBeInTheDocument();
  });
});
