import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { VideoScript } from '@/lib/contracts/video-scripts';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string | number>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
  }),
}));

import { ScriptReviewCard } from '../script-review-card';

function script(overrides: Partial<VideoScript> = {}): VideoScript {
  return {
    id: 'script-1',
    personaId: 'persona-1',
    promptVersionId: null,
    title: 'Morning routine',
    hook: 'Nobody tells you this',
    body: 'Scene 1: kitchen.',
    scene: { outfit: { top: 'white linen shirt' }, lighting: 'soft_daylight', framing: 'waist_up' },
    sources: [{ url: 'https://news.example.com/sleep', title: 'Sleep trial', excerpt: 'adults who slept seven hours reported' }],
    sourcesVerifiedAt: new Date(Date.now() - 60_000).toISOString(),
    status: 'draft',
    reviewNote: null,
    createdAt: new Date(Date.now() - 120_000).toISOString(),
    reviewedAt: null,
    claimedAt: null,
    ...overrides,
  };
}

afterEach(cleanup);

describe('ScriptReviewCard', () => {
  it('shows every source with its link, host and excerpt', () => {
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} onDecide={vi.fn()} />);
    const link = screen.getByRole('link', { name: /Sleep trial/ });
    expect(link).toHaveAttribute('href', 'https://news.example.com/sleep');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(screen.getByText('news.example.com')).toBeInTheDocument();
    expect(screen.getByText('adults who slept seven hours reported')).toBeInTheDocument();
    expect(screen.getByTestId('script-sources-verified')).toHaveTextContent('scripts.sourcesVerified');
  });

  it('approves with the trimmed note', () => {
    const onDecide = vi.fn();
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} onDecide={onDecide} />);
    fireEvent.change(screen.getByTestId('script-review-note'), { target: { value: '  shorter hook  ' } });
    fireEvent.click(screen.getByTestId('script-approve'));
    expect(onDecide).toHaveBeenCalledWith('approve', 'shorter hook');
  });

  it('rejects without a note when the note is blank', () => {
    const onDecide = vi.fn();
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} onDecide={onDecide} />);
    fireEvent.change(screen.getByTestId('script-review-note'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('script-reject'));
    expect(onDecide).toHaveBeenCalledWith('reject', null);
  });

  it.each([
    ['no sources', { sources: [] }],
    ['unverified sources', { sourcesVerifiedAt: null }],
  ])('only allows rejecting a script with %s', (_label, overrides) => {
    render(<ScriptReviewCard script={script(overrides)} personaName="Ana" pending={false} onDecide={vi.fn()} />);
    expect(screen.getByTestId('script-approve')).toBeDisabled();
    expect(screen.getByTestId('script-reject')).toBeEnabled();
    expect(screen.getByTestId('script-sources-missing')).toHaveTextContent('scripts.sourcesMissing');
  });

  it('disables every control while a decision is pending', () => {
    render(<ScriptReviewCard script={script()} personaName="Ana" pending onDecide={vi.fn()} />);
    expect(screen.getByTestId('script-approve')).toBeDisabled();
    expect(screen.getByTestId('script-reject')).toBeDisabled();
    expect(screen.getByTestId('script-review-note')).toBeDisabled();
  });
});
