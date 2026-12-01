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
import type { ScriptListenProps } from '../script-listen-controls';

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

function listen(overrides: Partial<ScriptListenProps> = {}): ScriptListenProps {
  return {
    languageOptions: [
      { value: 'en-US', label: 'American English' },
      { value: 'pt-BR', label: 'Brazilian Portuguese' },
    ],
    language: 'en-US',
    speaking: false,
    failed: false,
    onLanguageChange: vi.fn(),
    onListen: vi.fn(),
    onStop: vi.fn(),
    ...overrides,
  };
}

afterEach(cleanup);

describe('ScriptReviewCard', () => {
  it('shows every source with its link, host and excerpt', () => {
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} listen={listen()} onDecide={vi.fn()} />);
    const link = screen.getByRole('link', { name: /Sleep trial/ });
    expect(link).toHaveAttribute('href', 'https://news.example.com/sleep');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(screen.getByText('news.example.com')).toBeInTheDocument();
    expect(screen.getByText('adults who slept seven hours reported')).toBeInTheDocument();
    expect(screen.getByTestId('script-sources-verified')).toHaveTextContent('scripts.sourcesVerified');
  });

  it('approves with the trimmed note', () => {
    const onDecide = vi.fn();
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} listen={listen()} onDecide={onDecide} />);
    fireEvent.change(screen.getByTestId('script-review-note'), { target: { value: '  shorter hook  ' } });
    fireEvent.click(screen.getByTestId('script-approve'));
    expect(onDecide).toHaveBeenCalledWith('approve', 'shorter hook');
  });

  it('rejects without a note when the note is blank', () => {
    const onDecide = vi.fn();
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} listen={listen()} onDecide={onDecide} />);
    fireEvent.change(screen.getByTestId('script-review-note'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('script-reject'));
    expect(onDecide).toHaveBeenCalledWith('reject', null);
  });

  it.each([
    ['no sources', { sources: [] }],
    ['unverified sources', { sourcesVerifiedAt: null }],
  ])('only allows rejecting a script with %s', (_label, overrides) => {
    render(<ScriptReviewCard script={script(overrides)} personaName="Ana" pending={false} listen={listen()} onDecide={vi.fn()} />);
    expect(screen.getByTestId('script-approve')).toBeDisabled();
    expect(screen.getByTestId('script-reject')).toBeEnabled();
    expect(screen.getByTestId('script-sources-missing')).toHaveTextContent('scripts.sourcesMissing');
  });

  it('disables every control while a decision is pending', () => {
    render(<ScriptReviewCard script={script()} personaName="Ana" pending listen={listen()} onDecide={vi.fn()} />);
    expect(screen.getByTestId('script-approve')).toBeDisabled();
    expect(screen.getByTestId('script-reject')).toBeDisabled();
    expect(screen.getByTestId('script-review-note')).toBeDisabled();
    expect(screen.getByTestId('script-listen-play')).toBeDisabled();
    expect(screen.getByTestId('script-listen-language')).toBeDisabled();
  });

  it('starts listening in the chosen voice language', () => {
    const props = listen();
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} listen={props} onDecide={vi.fn()} />);
    expect(screen.getByTestId('script-listen-language')).toHaveTextContent('American English');
    expect(screen.getByTestId('script-listen-language')).toHaveAttribute('aria-label', 'scripts.listenLanguage');
    expect(screen.getByTestId('script-listen-language')).toBeEnabled();
    expect(screen.getByTestId('script-listen-play')).toHaveTextContent('scripts.listen');
    fireEvent.click(screen.getByTestId('script-listen-play'));
    expect(props.onListen).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('script-listen-stop')).not.toBeInTheDocument();
  });

  it('offers stop and locks the language while speaking', () => {
    const props = listen({ speaking: true });
    render(<ScriptReviewCard script={script()} personaName="Ana" pending={false} listen={props} onDecide={vi.fn()} />);
    expect(screen.queryByTestId('script-listen-play')).not.toBeInTheDocument();
    expect(screen.getByTestId('script-listen-stop')).toHaveTextContent('scripts.listenStop');
    expect(screen.getByTestId('script-listen-language')).toBeDisabled();
    fireEvent.click(screen.getByTestId('script-listen-stop'));
    expect(props.onStop).toHaveBeenCalledTimes(1);
  });

  it('disables stop while a decision is pending', () => {
    const props = listen({ speaking: true });
    render(<ScriptReviewCard script={script()} personaName="Ana" pending listen={props} onDecide={vi.fn()} />);
    expect(screen.getByTestId('script-listen-stop')).toBeDisabled();
    fireEvent.click(screen.getByTestId('script-listen-stop'));
    expect(props.onStop).not.toHaveBeenCalled();
  });

  it('shows a localized error when the browser could not speak', () => {
    render(
      <ScriptReviewCard script={script()} personaName="Ana" pending={false} listen={listen({ failed: true })} onDecide={vi.fn()} />,
    );
    expect(screen.getByTestId('script-listen-error')).toHaveTextContent('scripts.listenError');
  });

  it('hides the listen controls when the browser has no voices', () => {
    render(
      <ScriptReviewCard
        script={script()}
        personaName="Ana"
        pending={false}
        listen={listen({ languageOptions: [], language: null })}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('script-listen')).not.toBeInTheDocument();
  });

  it('hides the listen controls when the voice list is empty but a language is set', () => {
    render(
      <ScriptReviewCard
        script={script()}
        personaName="Ana"
        pending={false}
        listen={listen({ languageOptions: [] })}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('script-listen')).not.toBeInTheDocument();
  });

  it('hides the listen controls when no language is chosen but voices exist', () => {
    render(
      <ScriptReviewCard
        script={script()}
        personaName="Ana"
        pending={false}
        listen={listen({ language: null })}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('script-listen')).not.toBeInTheDocument();
  });
});
