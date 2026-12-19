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

import { ScriptCard } from '../script-card';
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
    status: 'ready',
    releaseNote: null,
    createdAt: new Date(Date.now() - 120_000).toISOString(),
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

describe('ScriptCard', () => {
  it('shows every source with its link, host and excerpt', () => {
    render(<ScriptCard script={script()} personaName="Ana" listen={listen()} />);
    const link = screen.getByRole('link', { name: /Sleep trial/ });
    expect(link).toHaveAttribute('href', 'https://news.example.com/sleep');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(screen.getByText('news.example.com')).toBeInTheDocument();
    expect(screen.getByText('adults who slept seven hours reported')).toBeInTheDocument();
    expect(screen.getByTestId('script-sources-verified')).toHaveTextContent('scripts.sourcesVerified');
  });

  it('offers no way to decide on a script', () => {
    render(<ScriptCard script={script()} personaName="Ana" listen={listen()} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button')).toEqual([screen.getByTestId('script-listen-play')]);
  });

  it('does not claim verified sources when there are none', () => {
    render(<ScriptCard script={script({ sourcesVerifiedAt: null })} personaName="Ana" listen={listen({ languageOptions: [], language: null })} />);
    expect(screen.queryByTestId('script-sources-verified')).not.toBeInTheDocument();
  });

  it('starts listening in the chosen voice language', () => {
    const props = listen();
    render(<ScriptCard script={script()} personaName="Ana" listen={props} />);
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
    render(<ScriptCard script={script()} personaName="Ana" listen={props} />);
    expect(screen.queryByTestId('script-listen-play')).not.toBeInTheDocument();
    expect(screen.getByTestId('script-listen-stop')).toHaveTextContent('scripts.listenStop');
    expect(screen.getByTestId('script-listen-language')).toBeDisabled();
    fireEvent.click(screen.getByTestId('script-listen-stop'));
    expect(props.onStop).toHaveBeenCalledTimes(1);
  });


  it('shows a localized error when the browser could not speak', () => {
    render(
      <ScriptCard script={script()} personaName="Ana" listen={listen({ failed: true })} />,
    );
    expect(screen.getByTestId('script-listen-error')).toHaveTextContent('scripts.listenError');
  });

  it('hides the listen controls when the browser has no voices', () => {
    render(
      <ScriptCard
        script={script()}
        personaName="Ana"
       
        listen={listen({ languageOptions: [], language: null })}
       
      />,
    );
    expect(screen.queryByTestId('script-listen')).not.toBeInTheDocument();
  });


  it('hides the listen controls when no language is chosen but voices exist', () => {
    render(
      <ScriptCard
        script={script()}
        personaName="Ana"
       
        listen={listen({ language: null })}
       
      />,
    );
    expect(screen.queryByTestId('script-listen')).not.toBeInTheDocument();
  });
});
