import '@testing-library/jest-dom/vitest';

const __nav = vi.hoisted(() => ({ search: new URLSearchParams(), replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => __nav.search,
  usePathname: () => '/test',
  useRouter: () => ({ replace: __nav.replace, push: __nav.push }),
}));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string, params?: Record<string, unknown>) => {
    if (params === undefined) return key;
    return `${key} [${Object.values(params).join(', ')}]`;
  };
  return { useI18n: () => ({ locale: 'en', setLocale: vi.fn(), t }) };
});

vi.mock('@/lib/experiments/comparison-query', () => ({ usePromptComparisonQuery: vi.fn() }));
vi.mock('@/lib/experiments/tests-query', () => ({ useExperimentTestsQuery: vi.fn() }));
vi.mock('@/lib/api', () => ({ useSocialAccountsQuery: vi.fn() }));
vi.mock('@/components/provider-icon', () => ({ ProviderIcon: ({ provider }: { provider: string }) => <span data-testid={`icon-${provider}`} /> }));
vi.mock('@/components/ui/tabs', () => ({
  Tabs: ({ children, onValueChange }: { children: React.ReactNode; onValueChange: (value: string) => void }) => (
    <div>
      {children}
      <button type="button" onClick={() => onValueChange('28d')}>pick-28d</button>
      <button type="button" onClick={() => onValueChange('90d')}>pick-90d</button>
    </div>
  ),
  TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsTrigger: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

import { ExperimentsView } from '../experiments-view';
import { useSocialAccountsQuery } from '@/lib/api';
import { usePromptComparisonQuery } from '@/lib/experiments/comparison-query';
import { useExperimentTestsQuery } from '@/lib/experiments/tests-query';
import type { PromptComparisonResponse } from '@/lib/contracts/experiments';

type PromptView = PromptComparisonResponse['accounts'][number]['prompts'][number];

function prompt(overrides: Partial<PromptView> = {}): PromptView {
  return {
    versionId: '11111111-1111-4111-8111-111111111111',
    slug: 'calm-hook',
    title: 'Calm hook',
    version: 2,
    hash: null,
    source: 'user',
    videos: 6,
    views: [9, 1, 4, 2, 8, 7],
    medianViews: 1234,
    publishFailures: { failed: 2, attempted: 8 },
    lift: 1.456,
    pValue: 0.03,
    label: 'clear',
    direction: 'above',
    ...overrides,
  };
}

function comparison(overrides: Partial<PromptComparisonResponse> = {}): PromptComparisonResponse {
  return {
    success: true,
    window: '7d',
    truncated: false,
    accounts: [
      {
        provider: 'youtube',
        accountId: 'yt-1',
        videos: 12,
        baselineViews: 900,
        prompts: [
          prompt(),
          prompt({ versionId: '22222222-2222-4222-8222-222222222222', slug: 'story-first-reels', title: 'Story first', version: 1, source: 'official', label: 'indicative', direction: 'below', lift: 0.8 }),
          prompt({ versionId: null, slug: null, title: null, version: null, hash: null, source: null, videos: 2, views: [3, 6], medianViews: null, lift: null, pValue: null, label: 'insufficient', direction: null }),
        ],
      },
    ],
    ...overrides,
  };
}

function queryReturns(value: Record<string, unknown>): { refetch: ReturnType<typeof vi.fn> } {
  const refetch = vi.fn();
  vi.mocked(usePromptComparisonQuery).mockReturnValue({ isLoading: false, isError: false, isFetching: false, refetch, ...value } as never);
  return { refetch };
}

beforeEach(() => {
  vi.mocked(usePromptComparisonQuery).mockReset();
  vi.mocked(useExperimentTestsQuery).mockReturnValue({ data: undefined } as never);
  vi.mocked(useSocialAccountsQuery).mockReturnValue({
    data: { accounts: [{ provider: 'youtube', channelId: 'yt-1', channelName: 'My channel', id: 'row-1' }] },
  } as never);
});

describe('ExperimentsView', () => {
  it('shows each account with its prompts, labels, lifts and the no-prompt group', () => {
    queryReturns({ data: comparison() });
    render(<ExperimentsView personaId="p-1" />);
    const card = screen.getByRole('region', { name: 'My channel' });
    expect(within(card).getByTestId('icon-youtube')).toBeInTheDocument();
    expect(within(card).getByText('experiments.accountSummary [12, 900]')).toBeInTheDocument();
    expect(within(card).getByText('Calm hook')).toBeInTheDocument();
    expect(within(card).getByText('experiments.version [2]')).toBeInTheDocument();
    expect(within(card).getByText('experiments.liftValue [1.46]')).toBeInTheDocument();
    expect(within(card).getAllByText('1,234')).toHaveLength(2);
    expect(within(card).getByText('experiments.labelClear')).toHaveAttribute('title', 'experiments.above');
    expect(within(card).getByText('experiments.labelClear').className).toContain('bg-success-soft');
    expect(within(card).getByText('experiments.labelIndicative')).toHaveAttribute('title', 'experiments.below');
    expect(within(card).getByText('experiments.official')).toBeInTheDocument();
    expect(within(card).getByText('experiments.noPrompt')).toBeInTheDocument();
    expect(within(card).getAllByText('experiments.sampleCount [6, 5, 10]')[0]?.className).toContain('text-warning');
    const unprompted = within(card).getByText('experiments.noPrompt').closest('li');
    expect(unprompted).not.toBeNull();
    expect(within(unprompted as HTMLElement).queryByText('experiments.publishFailures [2, 8]')).not.toBeInTheDocument();
    expect(within(card).getByText('experiments.labelInsufficient')).not.toHaveAttribute('title');
    expect(screen.getByText('experiments.howItWorks [5, 10]')).toBeInTheDocument();
  });

  it('colours a clear trailing prompt as destructive and falls back to the account id without a name', () => {
    vi.mocked(useSocialAccountsQuery).mockReturnValue({ data: undefined } as never);
    queryReturns({ data: comparison({ accounts: [{ provider: 'youtube', accountId: 'yt-9', videos: 6, baselineViews: null, prompts: [prompt({ direction: 'below', lift: 0.5 })] }] }) });
    render(<ExperimentsView personaId="p-1" />);
    expect(screen.getByRole('region', { name: 'yt-9' })).toBeInTheDocument();
    expect(screen.getByText('experiments.accountSummary [6, —]')).toBeInTheDocument();
    expect(screen.getByText('experiments.labelClear').className).toContain('bg-destructive-soft');
    expect(document.querySelector('[data-mark="baseline"]')).toBeNull();
  });

  it('switches the window from the tabs and ignores an unknown value', () => {
    queryReturns({ data: comparison() });
    render(<ExperimentsView personaId="p-1" />);
    expect(vi.mocked(usePromptComparisonQuery).mock.calls.at(-1)?.[0]).toBe('7d');
    fireEvent.click(screen.getByText('pick-28d'));
    expect(vi.mocked(usePromptComparisonQuery).mock.calls.at(-1)?.[0]).toBe('28d');
    fireEvent.click(screen.getByText('pick-90d'));
    expect(vi.mocked(usePromptComparisonQuery).mock.calls.at(-1)?.[0]).toBe('28d');
  });

  it('warns when the comparison was truncated', () => {
    queryReturns({ data: comparison({ truncated: true }) });
    render(<ExperimentsView personaId="p-1" />);
    expect(screen.getByText('experiments.truncated [2,000]')).toBeInTheDocument();
  });

  it('shows the empty state when no account has a prompt video', () => {
    queryReturns({ data: comparison({ accounts: [] }) });
    render(<ExperimentsView personaId="p-1" />);
    expect(screen.getByText('experiments.empty')).toBeInTheDocument();
  });

  it('lists the persona A/B tests with their status and result label', () => {
    queryReturns({ data: comparison() });
    vi.mocked(useExperimentTestsQuery).mockReturnValue({
      data: [{
        id: 'exp-1',
        personaId: 'p-1',
        provider: 'youtube',
        accountId: 'yt-1',
        variable: 'hook',
        metric: 'retention',
        hypothesis: 'A direct question beats a statement',
        variantA: { name: 'Question', description: 'Open with a question' },
        variantB: { name: 'Statement', description: 'Open with a fact' },
        thumbnailTag: null,
        targetPerVariant: 10,
        status: 'finished',
        stoppedBy: null,
        queuePosition: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        startedAt: '2026-12-01T00:00:00.000Z',
        endedAt: '2026-12-10T00:00:00.000Z',
        result: {
          metric: 'retention',
          window: '7d',
          pairs: 10,
          label: 'clear',
          leader: 'a',
          pValue: 0.01,
          difference: 4,
          arms: {
            a: { posts: 10, median: 40, lift: 1.2, pValue: 0.01, label: 'clear', direction: 'above' },
            b: { posts: 10, median: 36, lift: 1.0, pValue: 0.01, label: 'clear', direction: 'below' },
          },
        },
      }],
    } as never);
    render(<ExperimentsView personaId="p-1" />);
    const panel = screen.getByTestId('experiment-tests');
    expect(within(panel).getByText('hook, Question vs Statement')).toBeInTheDocument();
    expect(within(panel).getByText('experiments.labelClear')).toBeInTheDocument();
    expect(within(panel).getByText('finished, 10 experiments.abTestsPerVariant')).toBeInTheDocument();
  });


  it('shows the short prompt hash for content-addressed refs', () => {
    queryReturns({
      data: comparison({
        accounts: [{
          provider: 'youtube',
          accountId: 'yt-1',
          videos: 1,
          baselineViews: null,
          prompts: [prompt({ versionId: 'local:calm-hook@sha256:abcdef12', slug: 'calm-hook', hash: 'abcdef12' + '0'.repeat(56), version: null })],
        }],
      }),
    });
    render(<ExperimentsView personaId="p-1" />);
    expect(screen.getByText('#abcdef12')).toBeInTheDocument();
  });

  it('shows the A/B tests loading and error states and retries the query', () => {
    queryReturns({ data: comparison() });
    const refetch = vi.fn();
    vi.mocked(useExperimentTestsQuery).mockReturnValue({ data: undefined, isLoading: true, isError: false, isFetching: false, refetch } as never);
    const { rerender } = render(<ExperimentsView personaId="p-1" />);
    expect(within(screen.getByTestId('experiment-tests')).getByText('experiments.abTestsLoading')).toBeInTheDocument();
    vi.mocked(useExperimentTestsQuery).mockReturnValue({ data: undefined, isLoading: false, isError: true, isFetching: false, refetch } as never);
    rerender(<ExperimentsView personaId="p-1" />);
    expect(within(screen.getByTestId('experiment-tests')).getByText('experiments.abTestsLoadError')).toBeInTheDocument();
    fireEvent.click(screen.getByText('experiments.retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('plots each video, draws the median only from five videos, and warns when the sample is short of ten', () => {
    queryReturns({
      data: comparison({
        accounts: [{
          provider: 'youtube',
          accountId: 'yt-1',
          videos: 5,
          baselineViews: 6,
          prompts: [prompt({ videos: 5, views: [9, 1, 4, 2, 8], medianViews: 4, publishFailures: { failed: 2, attempted: 8 } })],
        }],
      }),
    });
    render(<ExperimentsView personaId="p-1" />);
    const plot = screen.getByRole('img', { name: 'experiments.chartLabel [Calm hook]' });
    expect(plot.querySelectorAll('circle')).toHaveLength(5);
    const median = plot.querySelector('[data-mark="median"]');
    const baseline = plot.querySelector('[data-mark="baseline"]');
    expect(median).not.toBeNull();
    expect(baseline?.getAttribute('stroke-dasharray')).toBe('4 3');
    const yOf = (view: number): number => Number(plot.querySelector(`circle[data-views="${view}"]`)?.getAttribute('cy'));
    const medianY = Number(median?.getAttribute('y1'));
    expect(yOf(9)).toBeLessThan(medianY);
    expect(medianY).toBeLessThan(yOf(1));
    expect(screen.getByText('experiments.sampleCount [5, 5, 10]').className).toContain('text-warning');
    expect(screen.getByText('experiments.publishFailures [2, 8]')).toBeInTheDocument();
    expect(screen.getByText('experiments.medianMark')).toBeInTheDocument();
    expect(screen.getByText('experiments.baselineMark')).toBeInTheDocument();
  });

  it('marks fewer than five videos as insufficient and hides the median line', () => {
    queryReturns({
      data: comparison({
        accounts: [{
          provider: 'youtube',
          accountId: 'yt-1',
          videos: 4,
          baselineViews: 3,
          prompts: [prompt({ videos: 4, views: [1, 2, 3, 4], medianViews: 2.5, publishFailures: { failed: 0, attempted: 0 } })],
        }],
      }),
    });
    render(<ExperimentsView personaId="p-1" />);
    expect(document.querySelector('[data-mark="median"]')).toBeNull();
    expect(screen.getByText('experiments.sampleCount [4, 5, 10]').className).toContain('text-destructive');
    expect(screen.getByText('experiments.publishFailuresNone')).toHaveClass('text-xs', 'text-muted-text');
  });


  it('pins the slug line and treats one failed publish as a failure', () => {
    queryReturns({
      data: comparison({
        accounts: [{
          provider: 'youtube',
          accountId: 'yt-1',
          videos: 8,
          baselineViews: null,
          prompts: [
            prompt({ publishFailures: { failed: 1, attempted: 1 } }),
            prompt({
              versionId: null,
              slug: null,
              title: null,
              version: null,
              source: null,
              videos: 2,
              views: [3, 6],
              medianViews: null,
              lift: null,
              pValue: null,
              label: 'insufficient',
              direction: null,
            }),
          ],
        }],
      }),
    });
    render(<ExperimentsView personaId="p-1" />);
    expect(screen.getByText('calm-hook')).toHaveClass('truncate');
    expect(screen.getByText('experiments.videos [6]')).toBeInTheDocument();
    expect(screen.getByText('experiments.sampleCount [6, 5, 10]')).toHaveClass('text-xs', 'font-semibold', 'text-warning');
    expect(screen.getByText('experiments.sampleCount [2, 5, 10]')).toHaveClass('text-xs', 'font-semibold', 'text-destructive');
    const quiet = screen.getByText('experiments.noPrompt').closest('li');
    expect(quiet).not.toBeNull();
    expect(within(quiet as HTMLElement).queryByText('experiments.version []')).not.toBeInTheDocument();
    expect((quiet as HTMLElement).querySelector('span.truncate')).toBeNull();
    expect(screen.getByText('experiments.publishFailures [1, 1]')).toHaveClass('text-xs', 'text-destructive');
  });

  it('shows a localized error with a retry for a failed fetch', () => {
    const { refetch } = queryReturns({ data: { success: false, error: 'HTTP 500' } });
    render(<ExperimentsView personaId="p-1" />);
    expect(screen.getByText('experiments.loadError')).toBeInTheDocument();
    expect(screen.queryByText('HTTP 500')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('experiments.retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
