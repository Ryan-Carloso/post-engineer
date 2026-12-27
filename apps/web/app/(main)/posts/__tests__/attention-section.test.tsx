import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { ReactNode } from 'react';

const hooks = vi.hoisted(() => ({
  retry: { isPending: false, isError: false, variables: undefined as unknown, mutate: vi.fn() },
  dismiss: { isPending: false, isError: false, variables: undefined as unknown, mutate: vi.fn() },
}));

vi.mock('@/lib/api-slot-retry', () => ({ useRetrySlotMutation: () => hooks.retry }));
vi.mock('@/lib/api-attention-dismiss', () => ({ useDismissAttentionMutation: () => hooks.dismiss }));
vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = () => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() });
  return { useI18n, I18nProvider };
});

import { AttentionSection } from '../attention-section';
import type { PostJoins } from '../post-joins';
import type { ScheduledSlot } from '@/lib/api';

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

function show(slots: ScheduledSlot[]): ReturnType<typeof within> {
  render(<AttentionSection slots={slots} joins={joins} />);
  const strip = within(screen.getByTestId('home-attention'));
  fireEvent.click(strip.getByRole('button', { name: 'home.attentionShow' }));
  return strip;
}

beforeEach(() => {
  vi.clearAllMocks();
  hooks.retry.isPending = false;
  hooks.retry.isError = false;
  hooks.retry.variables = undefined;
  hooks.dismiss.isPending = false;
  hooks.dismiss.isError = false;
  hooks.dismiss.variables = undefined;
});

describe('AttentionSection dismiss legs', () => {
  it('dismisses the failure legs of the slot', () => {
    const strip = show([slot({ providerFailures: [ytFailure] })]);
    fireEvent.click(strip.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith({
      slotId: 's1',
      legs: [{ provider: 'youtube', accountId: 'a', code: 'upload_limit' }],
    });
  });

  it('keeps a leg reported as both a failure and a notice', () => {
    const failure = { ...ytFailure, code: 'retries_exhausted' as const };
    const notice = { provider: 'youtube', accountId: 'a', code: 'retries_exhausted' as const, requiresUser: true as const, notice: '' };
    const strip = show([slot({ providerFailures: [failure], userNotices: [notice] })]);
    fireEvent.click(strip.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith({
      slotId: 's1',
      legs: [{ provider: 'youtube', accountId: 'a', code: 'retries_exhausted' }],
    });
  });

  it('dismisses a leg that only arrived as a user notice', () => {
    const notice = { provider: 'youtube', accountId: 'a', code: 'token_expired' as const, requiresUser: true as const, notice: '' };
    const strip = show([slot({ status: 'publishing', userNotices: [notice] })]);
    fireEvent.click(strip.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith({
      slotId: 's1',
      legs: [{ provider: 'youtube', accountId: 'a', code: 'token_expired' }],
    });
  });

  it('falls back to the slot-level dismissal for an unexplained failure', () => {
    const strip = show([slot()]);
    expect(strip.getByText('posts.cardFailedPermanent')).toBeInTheDocument();
    fireEvent.click(strip.getByTestId('attention-dismiss'));
    expect(hooks.dismiss.mutate).toHaveBeenCalledWith({
      slotId: 's1',
      legs: [{ provider: 'slot', accountId: '', code: 'slot_failed' }],
    });
  });

  it('calls an unexplained expired slot expired, not failed', () => {
    const strip = show([slot({ status: 'expired' })]);
    expect(strip.getByText('posts.cardExpired')).toBeInTheDocument();
    expect(strip.queryByText('posts.cardFailedPermanent')).not.toBeInTheDocument();
  });
});

describe('AttentionSection row state', () => {
  it('shows the unknown-title copy for a slot without a title', () => {
    const strip = show([slot({ title: null, providerFailures: [ytFailure] })]);
    expect(strip.getByText('posts.unknownTitle')).toBeInTheDocument();
  });

  it('disables only the dismiss button of the slot being dismissed', () => {
    hooks.dismiss.isPending = true;
    hooks.dismiss.variables = { slotId: 's1', legs: [] };
    const strip = show([
      slot({ id: 's1', providerFailures: [ytFailure] }),
      slot({ id: 's2', providerFailures: [ytFailure] }),
    ]);
    const buttons = strip.getAllByTestId('attention-dismiss');
    expect(buttons[0]).toBeDisabled();
    expect(buttons[1]).not.toBeDisabled();
  });

  it('disables the dismiss button while its own dismissal runs', () => {
    hooks.dismiss.isPending = true;
    hooks.dismiss.variables = { slotId: 's1', legs: [{ provider: 'youtube', accountId: 'a', code: 'upload_limit' }] };
    const strip = show([slot({ providerFailures: [ytFailure] })]);
    expect(strip.getByTestId('attention-dismiss')).toBeDisabled();
  });

  it('shows the handled error only on the slot whose dismissal failed', () => {
    hooks.dismiss.isError = true;
    hooks.dismiss.variables = { slotId: 's1', legs: [] };
    const strip = show([
      slot({ id: 's1', providerFailures: [ytFailure] }),
      slot({ id: 's2', providerFailures: [ytFailure] }),
    ]);
    const rows = strip.getAllByTestId('attention-row');
    expect(within(rows[0] as HTMLElement).getByText('home.markHandledError')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText('home.markHandledError')).not.toBeInTheDocument();
  });

  it('shows the handled error on the slot whose dismissal failed', () => {
    hooks.dismiss.isError = true;
    hooks.dismiss.variables = { slotId: 's1', legs: [] };
    const strip = show([slot({ providerFailures: [ytFailure] })]);
    expect(strip.getByText('home.markHandledError')).toBeInTheDocument();
  });

  it('shows the retry error only on the slot whose retry failed', () => {
    hooks.retry.isError = true;
    hooks.retry.variables = 'other';
    const strip = show([slot({ providerFailures: [ytFailure] })]);
    expect(strip.queryByText('posts.retryError')).not.toBeInTheDocument();
  });

  it('shows the retry error on the slot whose retry failed', () => {
    hooks.retry.isError = true;
    hooks.retry.variables = 's1';
    const strip = show([slot({ providerFailures: [ytFailure] })]);
    expect(strip.getByText('posts.retryError')).toBeInTheDocument();
  });
});

describe('AttentionSection row facts', () => {
  it('names the persona of the schedule and falls back for a removed one', () => {
    const strip = show([
      slot({ id: 's1', providerFailures: [ytFailure], schedule: { personaId: 'p1', providers: ['youtube'], accountIds: ['a'] } }),
      slot({ id: 's2', providerFailures: [ytFailure], schedule: { personaId: 'gone', providers: ['youtube'], accountIds: ['a'] } }),
      slot({ id: 's3', providerFailures: [ytFailure], schedule: null }),
    ]);
    expect(strip.getByText('Viva Leve')).toBeInTheDocument();
    expect(strip.getByText('posts.personaFallback')).toBeInTheDocument();
  });

  it('caps the provider icons at four and counts the rest', () => {
    const strip = show([
      slot({
        providerFailures: [ytFailure],
        schedule: { personaId: null, providers: ['youtube', 'instagram', 'bluesky', 'linkedin', 'threads'], accountIds: [] },
      }),
    ]);
    expect(strip.getByText('+1')).toBeInTheDocument();
  });
});
