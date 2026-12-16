import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { VideoScript } from '@/lib/contracts/video-scripts';
import type { ReviewScriptResult } from '@/lib/video-scripts-client';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string | number>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
  }),
}));

const state = vi.hoisted(() => ({
  drafts: { data: undefined as { scripts: VideoScript[]; truncated: boolean } | undefined, isLoading: false, isError: false },
  pending: false,
  variables: undefined as { id: string; decision: string; note: string | null } | undefined,
  mutate: vi.fn(),
  speech: {
    languageOptions: [] as { value: string; label: string }[],
    language: null as string | null,
    setLanguage: vi.fn(),
    speakingId: null as string | null,
    failedId: null as string | null,
    speak: vi.fn(),
    stop: vi.fn(),
  },
}));

vi.mock('@/lib/use-script-speech', () => ({
  useScriptSpeech: () => state.speech,
}));

vi.mock('@/lib/video-scripts-client', () => ({
  useDraftScriptsQuery: () => state.drafts,
  useReviewScriptMutation: () => ({ mutate: state.mutate, isPending: state.pending, variables: state.variables }),
}));
vi.mock('@/lib/api', () => ({
  usePersonasQuery: () => ({ data: [{ id: 'persona-1', name: 'Ana' }] }),
}));

import ScriptsPage from '../page';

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

function respondWith(result: ReviewScriptResult): void {
  state.mutate.mockImplementation((_vars: unknown, options: { onSuccess: (value: ReviewScriptResult) => void }) => {
    options.onSuccess(result);
  });
}

beforeEach(() => {
  state.drafts = { data: { scripts: [script()], truncated: false }, isLoading: false, isError: false };
  state.pending = false;
  state.variables = undefined;
  state.mutate.mockReset();
  state.speech.languageOptions = [];
  state.speech.language = null;
  state.speech.speakingId = null;
  state.speech.failedId = null;
  state.speech.speak.mockReset();
  state.speech.stop.mockReset();
  state.speech.setLanguage.mockReset();
});

function withVoices(): void {
  state.speech.languageOptions = [{ value: 'en-US', label: 'American English' }];
  state.speech.language = 'en-US';
}

function cardFor(id: string): HTMLElement {
  const card = screen
    .getAllByTestId('script-review-card')
    .find((element) => element.getAttribute('data-script-id') === id);
  expect(card).toBeDefined();
  return card as HTMLElement;
}

afterEach(cleanup);

describe('ScriptsPage', () => {
  it('lists drafts with the persona name and sends the decision', () => {
    respondWith({ success: true, script: script({ status: 'approved' }) });
    render(<ScriptsPage />);
    expect(screen.getByText('Ana')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('script-approve'));
    expect(state.mutate).toHaveBeenCalledWith({ id: 'script-1', decision: 'approve', note: null }, expect.any(Object));
    expect(screen.getByTestId('scripts-feedback')).toHaveTextContent('scripts.approved');
  });

  it.each([
    ['SCRIPT_STATE_CONFLICT', 'scripts.stateConflict'],
    ['SCRIPT_SOURCES_MISSING', 'scripts.sourcesMissing'],
    ['INTERNAL_ERROR', 'scripts.reviewError'],
    [null, 'scripts.reviewError'],
  ])('maps the %s failure to a localized message', (code, key) => {
    respondWith({ success: false, status: 409, code });
    render(<ScriptsPage />);
    fireEvent.click(screen.getByTestId('script-reject'));
    expect(screen.getByTestId('scripts-error')).toHaveTextContent(key);
  });

  it('shows the localized error when the mutation throws', () => {
    state.mutate.mockImplementation((_vars: unknown, options: { onError: () => void }) => options.onError());
    render(<ScriptsPage />);
    fireEvent.click(screen.getByTestId('script-reject'));
    expect(screen.getByTestId('scripts-error')).toHaveTextContent('scripts.reviewError');
  });

  it('shows the empty state when no draft waits', () => {
    state.drafts = { data: { scripts: [], truncated: false }, isLoading: false, isError: false };
    render(<ScriptsPage />);
    expect(screen.getByText('scripts.emptyTitle')).toBeInTheDocument();
  });

  it('shows the load error', () => {
    state.drafts = { data: undefined, isLoading: false, isError: true };
    render(<ScriptsPage />);
    expect(screen.getByText('scripts.loadError')).toBeInTheDocument();
  });

  it('says when the list is truncated', () => {
    state.drafts = { data: { scripts: [script()], truncated: true }, isLoading: false, isError: false };
    render(<ScriptsPage />);
    expect(screen.getByTestId('scripts-truncated')).toHaveTextContent('scripts.truncated {"count":1}');
  });

  it('disables only the card whose decision is pending', () => {
    state.pending = true;
    state.variables = { id: 'script-1', decision: 'reject', note: null };
    render(<ScriptsPage />);
    expect(screen.getByTestId('script-reject')).toBeDisabled();
  });

  it('keeps other cards enabled while a decision is pending', () => {
    state.drafts = { data: { scripts: [script(), script({ id: 'script-2' })], truncated: false }, isLoading: false, isError: false };
    state.pending = true;
    state.variables = { id: 'script-1', decision: 'reject', note: null };
    render(<ScriptsPage />);
    expect(screen.getAllByTestId('script-reject')[0]).toBeDisabled();
    expect(screen.getAllByTestId('script-reject')[1]).not.toBeDisabled();
  });

  it('stops speech before deciding when this script is speaking', () => {
    respondWith({ success: true, script: script({ status: 'approved' }) });
    state.speech.speakingId = 'script-1';
    render(<ScriptsPage />);
    fireEvent.click(screen.getByTestId('script-approve'));
    expect(state.speech.stop).toHaveBeenCalledTimes(1);
    expect(state.mutate).toHaveBeenCalledWith({ id: 'script-1', decision: 'approve', note: null }, expect.any(Object));
  });

  it('leaves speech alone when another script is speaking', () => {
    respondWith({ success: true, script: script({ status: 'approved' }) });
    state.speech.speakingId = 'script-2';
    render(<ScriptsPage />);
    fireEvent.click(screen.getByTestId('script-approve'));
    expect(state.speech.stop).not.toHaveBeenCalled();
  });

  it('offers stop only on the speaking script', () => {
    withVoices();
    state.drafts = { data: { scripts: [script(), script({ id: 'script-2', title: 'Evening wind-down' })], truncated: false }, isLoading: false, isError: false };
    state.speech.speakingId = 'script-1';
    render(<ScriptsPage />);
    const speakingCard = cardFor('script-1');
    const idleCard = cardFor('script-2');
    expect(within(speakingCard).getByTestId('script-listen-stop')).toBeInTheDocument();
    expect(within(speakingCard).queryByTestId('script-listen-play')).not.toBeInTheDocument();
    expect(within(idleCard).getByTestId('script-listen-play')).toBeInTheDocument();
    expect(within(idleCard).queryByTestId('script-listen-stop')).not.toBeInTheDocument();
  });

  it('shows the listen error only on the failed script', () => {
    withVoices();
    state.drafts = { data: { scripts: [script(), script({ id: 'script-2', title: 'Evening wind-down' })], truncated: false }, isLoading: false, isError: false };
    state.speech.failedId = 'script-1';
    render(<ScriptsPage />);
    expect(within(cardFor('script-1')).getByTestId('script-listen-error')).toHaveTextContent('scripts.listenError');
    expect(within(cardFor('script-2')).queryByTestId('script-listen-error')).not.toBeInTheDocument();
  });

  it('reads the hook then the body when listening', () => {
    withVoices();
    render(<ScriptsPage />);
    fireEvent.click(screen.getByTestId('script-listen-play'));
    expect(state.speech.speak).toHaveBeenCalledWith('script-1', 'Nobody tells you this\n\nScene 1: kitchen.');
  });
});
