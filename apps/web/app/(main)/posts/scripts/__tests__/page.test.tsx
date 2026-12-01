import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  mutate: vi.fn(),
}));

vi.mock('@/lib/video-scripts-client', () => ({
  useDraftScriptsQuery: () => state.drafts,
  useReviewScriptMutation: () => ({ mutate: state.mutate, isPending: state.pending }),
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
  state.mutate.mockReset();
});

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

  it('disables the cards while a decision is pending', () => {
    state.pending = true;
    render(<ScriptsPage />);
    expect(screen.getByTestId('script-reject')).toBeDisabled();
  });
});
