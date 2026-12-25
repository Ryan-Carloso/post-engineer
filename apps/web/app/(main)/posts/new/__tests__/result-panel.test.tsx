import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

let testLocale: 'pt' | 'en' = 'pt';

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string, vars?: Record<string, string | number>): string =>
    vars === undefined ? key : `${key}(${JSON.stringify(vars)})`;
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  return {
    useI18n: () => ({ t, locale: testLocale, setLocale: vi.fn() }),
    I18nProvider,
  };
});

import { ResultPanel } from '../result-panel';
import { I18nProvider } from '@/lib/i18n/provider';
import type { PublishResult } from '@/lib/post-composer/request';

function renderPanel(result: PublishResult, timezone = 'Europe/Lisbon') {
  const onAgain = vi.fn();
  const utils = render(
    <I18nProvider>
      <ResultPanel result={result} timezone={timezone} onAgain={onAgain} />
    </I18nProvider>,
  );
  return { ...utils, onAgain };
}

afterEach(() => {
  testLocale = 'pt';
});

const SCHEDULED: Extract<PublishResult, { mode: 'scheduled' }> = {
  mode: 'scheduled',
  replayed: false,
  scheduleId: 'schedule-1',
  slots: [{ id: 'slot-1', slotAt: '2026-12-02T20:00:00Z', title: 'A day in Lisbon', status: 'ready' }],
  similarPost: null,
};

const ASAP: Extract<PublishResult, { mode: 'asap' }> = {
  mode: 'asap',
  success: true,
  replayed: false,
  similarPost: null,
  publishes: [
    {
      provider: 'youtube',
      success: true,
      results: [{ accountId: 'ch-1', success: true, videoUrl: 'https://youtu.be/x' }],
    },
    {
      provider: 'instagram',
      success: false,
      results: [{ accountId: 'ig-1', success: false, error: 'quota' }],
    },
  ],
};

describe('ResultPanel', () => {
  it('renders the scheduled success with the first slot date and link', () => {
    renderPanel(SCHEDULED);
    expect(screen.getByTestId('composer-result')).toBeInTheDocument();
    expect(screen.getByText('composer.successScheduledTitle')).toBeInTheDocument();
    expect(screen.getByText(/dezembro/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'composer.successViewPost' })).toHaveAttribute(
      'href',
      '/posts/slot-1',
    );
    expect(screen.getByRole('link', { name: 'composer.successScheduledAction' })).toHaveAttribute(
      'href',
      '/posts',
    );
    expect(screen.queryByText('composer.resultReplayed')).not.toBeInTheDocument();
  });

  it('formats the slot date in the english locale', () => {
    testLocale = 'en';
    renderPanel(SCHEDULED);
    expect(screen.getByText(/December/)).toBeInTheDocument();
  });

  it('shows the replayed note on a scheduled replay', () => {
    renderPanel({ ...SCHEDULED, replayed: true });
    expect(screen.getByText('composer.resultReplayed')).toBeInTheDocument();
  });

  it('renders the scheduled success without a slot link when there are no slots', () => {
    renderPanel({ ...SCHEDULED, slots: [] });
    expect(screen.getByText('composer.successScheduledTitle')).toBeInTheDocument();
    expect(screen.getByText('composer.successScheduledBodyNoDate')).toBeInTheDocument();
    expect(screen.queryByText(/composer.successScheduledBody\(/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'composer.successViewPost' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'composer.successScheduledAction' })).toHaveAttribute(
      'href',
      '/posts',
    );
  });

  it('keeps an unparseable slot date as-is', () => {
    renderPanel({ ...SCHEDULED, slots: [{ id: 'slot-9', slotAt: 'not-a-date', title: 'T', status: 'ready' }] });
    expect(screen.getByText('composer.successScheduledBody({"date":"not-a-date"})')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'composer.successViewPost' })).toHaveAttribute(
      'href',
      '/posts/slot-9',
    );
  });

  it('renders the asap success with provider labels, outcomes and links', () => {
    renderPanel(ASAP);
    expect(screen.getByText('composer.successAsapTitle')).toBeInTheDocument();
    expect(screen.getByText('YouTube')).toBeInTheDocument();
    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByText('ch-1')).toBeInTheDocument();
    expect(screen.getByText('ig-1')).toBeInTheDocument();
    expect(screen.getByText('composer.resultOk')).toBeInTheDocument();
    expect(screen.getByText('composer.resultFailed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'composer.successViewPost' })).toHaveAttribute(
      'href',
      'https://youtu.be/x',
    );
    expect(screen.queryByText('composer.resultReplayed')).not.toBeInTheDocument();
  });

  it('renders a queued publish with a link to its post and no per-account results', () => {
    const { onAgain } = renderPanel({
      mode: 'queued',
      replayed: true,
      slot: { id: 'slot-7', slotAt: '2026-12-02T20:00:00Z', status: 'ready' },
      similarPost: null,
    });
    expect(screen.getByText('composer.successQueuedTitle')).toBeInTheDocument();
    expect(screen.getByText('composer.successQueuedBody')).toBeInTheDocument();
    expect(screen.getByText('composer.resultReplayed')).toBeInTheDocument();
    expect(screen.queryByText('composer.resultOk')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'composer.successViewPost' })).toHaveAttribute('href', '/posts/slot-7');
    fireEvent.click(screen.getByRole('button', { name: 'composer.successAgain' }));
    expect(onAgain).toHaveBeenCalledTimes(1);
  });

  it('renders the partial title when any publish failed', () => {
    renderPanel({ ...ASAP, success: false, replayed: true });
    expect(screen.getByText('composer.successPartialTitle')).toBeInTheDocument();
    expect(screen.queryByText('composer.successAsapTitle')).not.toBeInTheDocument();
    expect(screen.getByText('composer.resultReplayed')).toBeInTheDocument();
  });

  it('links the permalink when there is no video URL', () => {
    renderPanel({
      mode: 'asap',
      success: true,
      replayed: false,
      similarPost: null,
      publishes: [
        {
          provider: 'threads',
          success: true,
          results: [{ accountId: 'th-1', success: true, permalink: 'https://threads.net/p/1' }],
        },
      ],
    });
    expect(screen.getByText('Threads')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'composer.successViewPost' })).toHaveAttribute(
      'href',
      'https://threads.net/p/1',
    );
  });

  it('shows no link when the account has neither a video URL nor a permalink', () => {
    renderPanel({
      mode: 'asap',
      success: true,
      replayed: false,
      similarPost: null,
      publishes: [
        {
          provider: 'youtube',
          success: true,
          results: [{ accountId: 'ch-1', success: true }],
        },
      ],
    });
    expect(screen.queryByRole('link', { name: 'composer.successViewPost' })).not.toBeInTheDocument();
    expect(screen.getByText('composer.resultOk')).toBeInTheDocument();
  });

  it('renders an unknown provider by its raw name', () => {
    renderPanel({
      mode: 'asap',
      success: true,
      replayed: false,
      similarPost: null,
      publishes: [
        {
          provider: 'mystery',
          success: true,
          results: [{ accountId: 'm-1', success: true }],
        },
      ],
    });
    expect(screen.getByText('mystery')).toBeInTheDocument();
  });

  it('calls onAgain when the again button is clicked', () => {
    const { onAgain } = renderPanel(SCHEDULED);
    fireEvent.click(screen.getByRole('button', { name: 'composer.successAgain' }));
    expect(onAgain).toHaveBeenCalledTimes(1);
  });
});

describe('ResultPanel near-duplicate copy warning', () => {
  const similarPost = { id: 'slot-old', title: 'A day in Lisbon', similarity: 0.874 };

  it('shows the amber warning on a scheduled result with a link to the similar post', () => {
    renderPanel({ ...SCHEDULED, similarPost });
    const note = screen.getByTestId('composer-near-duplicate');
    expect(note).toHaveAttribute('role', 'status');
    expect(note.className).toContain('text-warning');
    expect(note).toHaveTextContent('composer.nearDuplicateWarning({"title":"A day in Lisbon","percent":87})');
    expect(screen.getByRole('link', { name: 'composer.nearDuplicateOpen' })).toHaveAttribute('href', '/posts/slot-old');
  });

  it('shows the warning on a published result and names an untitled post', () => {
    renderPanel({ ...ASAP, similarPost: { ...similarPost, title: null } });
    expect(screen.getByTestId('composer-near-duplicate')).toHaveTextContent(
      'composer.nearDuplicateWarning({"title":"composer.nearDuplicateUntitled","percent":87})',
    );
  });

  it('shows no warning when the copy is new', () => {
    renderPanel(SCHEDULED);
    expect(screen.queryByTestId('composer-near-duplicate')).not.toBeInTheDocument();
    renderPanel(ASAP);
    expect(screen.queryByTestId('composer-near-duplicate')).not.toBeInTheDocument();
  });
});
