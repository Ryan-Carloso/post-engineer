import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';

const hooks = vi.hoisted(() => ({
  retry: { isPending: false, isError: false, variables: undefined as unknown, mutate: vi.fn() },
  dismiss: { isPending: false, isError: false, variables: undefined as unknown, mutate: vi.fn() },
  mute: { isError: false, variables: undefined as unknown, mutate: vi.fn() },
  seen: { isPending: false, isError: false, variables: undefined as unknown, mutate: vi.fn() },
}));

vi.mock('@/lib/api-slot-retry', () => ({ useRetrySlotMutation: () => hooks.retry }));
vi.mock('@/lib/api-attention-dismiss', () => ({ useDismissAttentionMutation: () => hooks.dismiss }));
vi.mock('@/lib/api-attention-mute', () => ({ useMuteAttentionMutation: () => hooks.mute }));
vi.mock('@/lib/api-comment-notices', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-comment-notices')>();
  return { ...actual, useCommentSeenMutation: () => hooks.seen };
});
vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = () => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() });
  return { useI18n, I18nProvider };
});

import { NotificationsBell } from '../notifications-panel';
import type { PostJoins } from '../post-joins';
import type { ScheduledSlot } from '@/lib/api';
import type { CommentNotice } from '@/lib/api-comment-notices';

const joins: PostJoins = {
  personaNameById: new Map([['p1', 'Viva Leve']]),
  personaPhotoById: new Map(),
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
};

function slot(overrides: Partial<ScheduledSlot> = {}): ScheduledSlot {
  return {
    id: 's1',
    scheduleId: 'sch1',
    slotAt: '2030-06-14T09:00:00.000Z',
    status: 'failed',
    title: 'Broken post',
    ...overrides,
  };
}

const ytFailure = {
  provider: 'youtube', accountId: 'a', code: 'upload_limit', status: 'failed' as const, requiresUser: true, notice: '',
};

function notice(id: string, overrides: Partial<CommentNotice> = {}): CommentNotice {
  return { id, postId: `post-${id}`, provider: 'youtube', title: `Video ${id}`, count: 1, url: `https://www.youtube.com/watch?v=${id}`, ...overrides };
}

function Bell({ slots, notices, loadedJoins = joins }: { slots: ScheduledSlot[]; notices: CommentNotice[]; loadedJoins?: PostJoins }) {
  const [open, setOpen] = useState(false);
  return <NotificationsBell slots={slots} joins={loadedJoins} notices={notices} open={open} onOpenChange={setOpen} />;
}

function show(slots: ScheduledSlot[], notices: CommentNotice[] = []): ReturnType<typeof within> {
  render(<Bell slots={slots} notices={notices} />);
  fireEvent.click(screen.getByTestId('notifications-trigger'));
  return within(screen.getByTestId('notifications-panel'));
}

beforeEach(() => {
  vi.clearAllMocks();
  hooks.retry.isPending = false;
  hooks.retry.isError = false;
  hooks.retry.variables = undefined;
  hooks.dismiss.isPending = false;
  hooks.dismiss.isError = false;
  hooks.dismiss.variables = undefined;
  hooks.mute.isError = false;
  hooks.mute.variables = undefined;
  hooks.seen.isPending = false;
  hooks.seen.isError = false;
  hooks.seen.variables = undefined;
});

describe('NotificationsBell badge', () => {
  it('shows the count of unresolved attention rows on the badge', () => {
    render(<Bell slots={[slot(), slot({ id: 's2' })]} notices={[]} />);
    expect(screen.getByTestId('notifications-badge')).toHaveTextContent('2');
  });

  it('adds unseen comment notices to the badge count', () => {
    render(<Bell slots={[slot()]} notices={[notice('a'), notice('b')]} />);
    expect(screen.getByTestId('notifications-badge')).toHaveTextContent('3');
  });

  it('hides the badge when nothing needs attention', () => {
    render(<Bell slots={[]} notices={[]} />);
    expect(screen.queryByTestId('notifications-badge')).not.toBeInTheDocument();
  });

  it('shows the empty state inside the panel when nothing needs attention', () => {
    const panel = show([]);
    expect(panel.getByText('home.notificationsEmpty')).toBeInTheDocument();
  });
});

describe('NotificationsBell comments section', () => {
  it('lists comment notices under their own heading with the network link', () => {
    const panel = show([], [notice('a', { count: 3 }), notice('b', { provider: 'bluesky', url: 'https://bsky.app/profile/x/post/b' })]);
    const section = within(panel.getByTestId('notifications-comments'));
    expect(section.getByText('home.notificationsComments')).toBeInTheDocument();
    expect(section.getAllByTestId('comment-notice')).toHaveLength(2);
    expect(section.getAllByRole('link', { name: /home.commentsOpen/ })[0]).toHaveAttribute('href', 'https://www.youtube.com/watch?v=a');
    expect(section.getAllByRole('link', { name: /home.commentsOpen/ })[1]).toHaveAttribute('href', 'https://bsky.app/profile/x/post/b');
    expect(panel.queryByTestId('notifications-needs-user')).not.toBeInTheDocument();
  });

  it('marks a notice as seen with its per-notice action', () => {
    const panel = show([], [notice('a')]);
    const section = within(panel.getByTestId('notifications-comments'));
    fireEvent.click(section.getByRole('button', { name: /home.commentsSeen/ }));
    expect(hooks.seen.mutate).toHaveBeenCalledWith('a');
  });

  it('shows the seen error on the notice that failed', () => {
    hooks.seen.isError = true;
    hooks.seen.variables = 'a';
    const panel = show([], [notice('a'), notice('b')]);
    const rows = within(panel.getByTestId('notifications-comments')).getAllByTestId('comment-notice');
    expect(within(rows[0] as HTMLElement).getByText('home.commentsSeenError')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText('home.commentsSeenError')).not.toBeInTheDocument();
  });

  it('groups problems and comments in one panel', () => {
    const panel = show([slot({ providerFailures: [ytFailure] })], [notice('a')]);
    expect(panel.getByTestId('notifications-needs-user')).toBeInTheDocument();
    expect(panel.getByTestId('notifications-comments')).toBeInTheDocument();
    expect(panel.getByText('home.notificationsNeedsUser')).toBeInTheDocument();
  });
});

describe('NotificationsBell dismiss legs', () => {
  it('dismisses every leg of the slot in one batch call', () => {
    const panel = show([slot({ providerFailures: [ytFailure] })]);
    fireEvent.click(panel.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledTimes(1);
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith([
      { slotId: 's1', provider: 'youtube', accountId: 'a', code: 'upload_limit' },
    ]);
  });

  it('keeps a leg reported as both a failure and a notice', () => {
    const failure = { ...ytFailure, code: 'retries_exhausted' as const };
    const notice = { provider: 'youtube', accountId: 'a', code: 'retries_exhausted' as const, requiresUser: true as const, notice: '' };
    const panel = show([slot({ providerFailures: [failure], userNotices: [notice] })]);
    fireEvent.click(panel.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith([
      { slotId: 's1', provider: 'youtube', accountId: 'a', code: 'retries_exhausted' },
    ]);
  });

  it('dismisses a leg that only arrived as a user notice', () => {
    const notice = { provider: 'youtube', accountId: 'a', code: 'token_expired' as const, requiresUser: true as const, notice: '' };
    const panel = show([slot({ status: 'publishing', userNotices: [notice] })]);
    fireEvent.click(panel.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith([
      { slotId: 's1', provider: 'youtube', accountId: 'a', code: 'token_expired' },
    ]);
  });

  it('falls back to the slot-level dismissal for an unexplained failure', () => {
    const panel = show([slot()]);
    expect(panel.getByText('posts.cardFailedPermanent')).toBeInTheDocument();
    fireEvent.click(panel.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith([
      { slotId: 's1', provider: 'slot', accountId: '', code: 'slot_failed' },
    ]);
  });

  it('calls an unexplained expired slot expired, not failed', () => {
    const panel = show([slot({ status: 'expired' })]);
    expect(panel.getByText('posts.cardExpired')).toBeInTheDocument();
    expect(panel.queryByText('posts.cardFailedPermanent')).not.toBeInTheDocument();
  });
});

describe('NotificationsBell bulk select', () => {
  it('select-all plus bulk dismiss sends ONE batch call covering every selected slot', () => {
    const panel = show([
      slot({ id: 's1', providerFailures: [ytFailure] }),
      slot({ id: 's2', providerFailures: [ytFailure] }),
    ]);
    fireEvent.click(panel.getByTestId('notifications-select-all'));
    fireEvent.click(panel.getByTestId('notifications-bulk-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledTimes(1);
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith([
      { slotId: 's1', provider: 'youtube', accountId: 'a', code: 'upload_limit' },
      { slotId: 's2', provider: 'youtube', accountId: 'a', code: 'upload_limit' },
    ], { onSuccess: expect.any(Function) });
  });

  it('shows the bulk bar only after a row is selected', () => {
    const panel = show([slot({ providerFailures: [ytFailure] })]);
    expect(panel.queryByTestId('notifications-bulk-dismiss')).not.toBeInTheDocument();
    fireEvent.click(panel.getByTestId('attention-select'));
    expect(panel.getByTestId('notifications-bulk-dismiss')).toBeInTheDocument();
  });

  it('bulk dismisses only the checked rows', () => {
    const panel = show([
      slot({ id: 's1', providerFailures: [ytFailure] }),
      slot({ id: 's2', providerFailures: [ytFailure] }),
    ]);
    fireEvent.click(panel.getAllByTestId('attention-select')[1] as HTMLElement);
    fireEvent.click(panel.getByTestId('notifications-bulk-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith([
      { slotId: 's2', provider: 'youtube', accountId: 'a', code: 'upload_limit' },
    ], { onSuccess: expect.any(Function) });
  });

  it('keeps the selection until the bulk dismissal succeeds', () => {
    const panel = show([slot({ providerFailures: [ytFailure] })]);
    fireEvent.click(panel.getByTestId('attention-select'));
    fireEvent.click(panel.getByTestId('notifications-bulk-dismiss'));
    expect(panel.getByTestId('attention-select')).toBeChecked();

    const options = hooks.dismiss.mutate.mock.calls[0]?.[1] as { onSuccess: () => void };
    act(() => options.onSuccess());
    expect(panel.getByTestId('attention-select')).not.toBeChecked();
  });
});

describe('NotificationsBell row state', () => {
  it('shows the unknown-title copy for a slot without a title', () => {
    const panel = show([slot({ title: null, providerFailures: [ytFailure] })]);
    expect(panel.getByText('posts.unknownTitle')).toBeInTheDocument();
  });

  it('disables only the dismiss button of the slot being dismissed', () => {
    hooks.dismiss.isPending = true;
    hooks.dismiss.variables = [{ slotId: 's1', provider: 'youtube', accountId: 'a', code: 'upload_limit' }];
    const panel = show([
      slot({ id: 's1', providerFailures: [ytFailure] }),
      slot({ id: 's2', providerFailures: [ytFailure] }),
    ]);
    const buttons = panel.getAllByTestId('attention-dismiss');
    expect(buttons[0]).toBeDisabled();
    expect(buttons[1]).not.toBeDisabled();
  });

  it('shows the handled error only on the slot whose dismissal failed', () => {
    hooks.dismiss.isError = true;
    hooks.dismiss.variables = [{ slotId: 's1', provider: 'youtube', accountId: 'a', code: 'upload_limit' }];
    const panel = show([
      slot({ id: 's1', providerFailures: [ytFailure] }),
      slot({ id: 's2', providerFailures: [ytFailure] }),
    ]);
    const rows = panel.getAllByTestId('attention-row');
    expect(within(rows[0] as HTMLElement).getByText('home.markHandledError')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText('home.markHandledError')).not.toBeInTheDocument();
  });

  it('shows the retry error on the slot whose retry failed', () => {
    hooks.retry.isError = true;
    hooks.retry.variables = 's1';
    const panel = show([slot({ providerFailures: [ytFailure] })]);
    expect(panel.getByText('posts.retryError')).toBeInTheDocument();
  });

  it('names the persona of the schedule and falls back for a removed one', () => {
    const panel = show([
      slot({ id: 's1', providerFailures: [ytFailure], schedule: { personaId: 'p1', providers: ['youtube'], accountIds: ['a'] } }),
      slot({ id: 's2', providerFailures: [ytFailure], schedule: { personaId: 'gone', providers: ['youtube'], accountIds: ['a'] } }),
      slot({ id: 's3', providerFailures: [ytFailure], schedule: null }),
    ]);
    expect(panel.getByText('Viva Leve')).toBeInTheDocument();
    expect(panel.getByText('posts.personaFallback')).toBeInTheDocument();
  });

  it('leaves the persona out while the names load, instead of calling it removed', () => {
    const loading: PostJoins = { ...joins, personaNameById: new Map(), isLoading: true };
    render(<Bell slots={[slot({ schedule: { personaId: 'p1', providers: ['youtube'], accountIds: ['a'] } })]} notices={[]} loadedJoins={loading} />);
    fireEvent.click(screen.getByTestId('notifications-trigger'));
    expect(screen.getByTestId('attention-row')).toBeInTheDocument();
    expect(screen.queryByText('posts.personaFallback')).not.toBeInTheDocument();
  });

  it('caps the provider icons at four and counts the rest', () => {
    const panel = show([
      slot({
        providerFailures: [ytFailure],
        schedule: { personaId: null, providers: ['youtube', 'instagram', 'bluesky', 'linkedin', 'threads'], accountIds: [] },
      }),
    ]);
    expect(panel.getByText('+1')).toBeInTheDocument();
  });
});

describe('NotificationsBell mutes', () => {
  const cause = { provider: '3speak', accountId: 'hive-1', code: 'rc_quota' as const };
  const rcFailure = { ...cause, status: 'retrying' as const, requiresUser: false, notice: '' };
  const showMuted = (slots: ScheduledSlot[] = []) => {
    render(
      <NotificationsBell slots={slots} joins={joins} notices={[]} mutes={[{ ...cause, accountName: 'projeto' }]} open onOpenChange={vi.fn()} />,
    );
    return within(screen.getByTestId('notifications-panel'));
  };

  it('mutes the cause only when the owner clicks', () => {
    const panel = show([slot({ status: 'publishing', providerFailures: [rcFailure] })]);
    expect(hooks.mute.mutate).not.toHaveBeenCalled();
    fireEvent.click(panel.getByTestId('attention-mute'));
    expect(hooks.mute.mutate).toHaveBeenCalledWith({ cause, muted: true });
  });

  it('offers no mute for a failure that needs the owner', () => {
    const panel = show([slot({ providerFailures: [{ ...rcFailure, code: 'token_expired', status: 'failed' }] })]);
    expect(panel.queryByTestId('attention-mute')).not.toBeInTheDocument();
  });

  it('lists muted alerts without counting them and turns one back on', () => {
    const panel = showMuted();
    expect(screen.queryByTestId('notifications-badge')).not.toBeInTheDocument();
    expect(panel.getByText('projeto')).toBeInTheDocument();
    fireEvent.click(panel.getByRole('button', { name: /home.unmute/ }));
    expect(hooks.mute.mutate).toHaveBeenCalledWith({ cause, muted: false });
  });

  it('shows the error where the change failed', () => {
    hooks.mute.isError = true;
    hooks.mute.variables = { cause, muted: true };
    expect(show([slot({ status: 'publishing', providerFailures: [rcFailure] })]).getByText('home.muteError')).toBeInTheDocument();
  });

  it('shows the error on the muted alert that could not be turned back on', () => {
    hooks.mute.isError = true;
    hooks.mute.variables = { cause, muted: false };
    expect(showMuted().getByText('home.muteError')).toBeInTheDocument();
  });
});

describe('NotificationsBell groups', () => {
  const waiting = { provider: '3speak', accountId: 'hive-1', code: 'rc_quota', status: 'retrying' as const, requiresUser: false, notice: '' };

  it('splits what needs the owner from what retries on its own, and counts only the first', () => {
    const panel = show([
      slot({ id: 's1', title: 'Failed', providerFailures: [ytFailure] }),
      slot({ id: 's2', title: 'Waiting', status: 'publishing', providerFailures: [waiting] }),
      slot({ id: 's3', title: 'Both', status: 'publishing', providerFailures: [waiting, ytFailure] }),
    ]);
    const needsUser = within(panel.getByTestId('notifications-needs-user'));
    const retrying = within(panel.getByTestId('notifications-retrying'));
    expect(needsUser.getAllByTestId('attention-row')).toHaveLength(2);
    expect(retrying.getAllByTestId('attention-row')).toHaveLength(1);
    expect(retrying.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByTestId('notifications-badge')).toHaveTextContent('2');
  });

  it('shows no badge and no empty text when everything retries on its own', () => {
    const panel = show([slot({ status: 'publishing', providerFailures: [waiting] })]);
    expect(screen.queryByTestId('notifications-badge')).not.toBeInTheDocument();
    expect(panel.queryByText('home.notificationsEmpty')).not.toBeInTheDocument();
    expect(panel.queryByTestId('notifications-needs-user')).not.toBeInTheDocument();
  });

  it('selects and dismisses inside one group only', () => {
    const panel = show([slot({ id: 's1', providerFailures: [ytFailure] }), slot({ id: 's2', status: 'publishing', providerFailures: [waiting] })]);
    const retrying = within(panel.getByTestId('notifications-retrying'));
    fireEvent.click(retrying.getByTestId('notifications-select-all'));
    fireEvent.click(retrying.getByTestId('notifications-bulk-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith(
      [{ slotId: 's2', provider: '3speak', accountId: 'hive-1', code: 'rc_quota' }],
      { onSuccess: expect.any(Function) },
    );
  });
});
