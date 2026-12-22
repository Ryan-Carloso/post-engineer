import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { enDictionary } from '@/lib/i18n';
import type { PersonaPersonalityVersion } from '@/lib/contracts/persona-personality';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => {
      const [section, name] = key.split('.');
      const template = (enDictionary as unknown as Record<string, Record<string, string>>)[section][name];
      return template.replace(/\{(\w+)\}/g, (_match, variable: string) => vars?.[variable] ?? '');
    },
    locale: 'en',
  }),
}));
vi.mock('@/lib/persona-personality-versions-api', () => ({
  usePersonaPersonalityVersionsQuery: vi.fn(),
  useRollbackPersonaPersonalityMutation: vi.fn(),
}));
vi.mock('@/lib/persona-personality-api', () => ({ usePersonaPersonalityWriting: vi.fn() }));

import { PersonaPersonalityHistory } from '../persona-personality-history';
import {
  usePersonaPersonalityVersionsQuery,
  useRollbackPersonaPersonalityMutation,
} from '@/lib/persona-personality-versions-api';
import { usePersonaPersonalityWriting } from '@/lib/persona-personality-api';

const copy = enDictionary.personaPersonality;
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function version(overrides: Partial<PersonaPersonalityVersion> & { version: number }): PersonaPersonalityVersion {
  return {
    author: 'owner',
    reason: null,
    evidencePostIds: null,
    restoredFrom: null,
    createdAt: '2026-12-20T10:00:00.000Z',
    markdown: '# Personality\n\n## Tone\n\ncalm\n',
    ...overrides,
  };
}

const mutate = vi.fn();
const fetchNextPage = vi.fn();

function mockQuery(state: Record<string, unknown>): void {
  vi.mocked(usePersonaPersonalityVersionsQuery).mockReturnValue({
    isPending: false,
    isError: false,
    data: undefined,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage,
    ...state,
  } as never);
}

function mockRollback(isPending = false): void {
  vi.mocked(useRollbackPersonaPersonalityMutation).mockReturnValue({ mutate, isPending } as never);
}

function renderHistory(props: { hasPersonality?: boolean; draftDirty?: boolean } = {}): void {
  render(
    <PersonaPersonalityHistory
      personaId={PERSONA_ID}
      hasPersonality={props.hasPersonality ?? true}
      draftDirty={props.draftDirty ?? false}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery({});
  mockRollback();
  vi.mocked(usePersonaPersonalityWriting).mockReturnValue(false);
});

describe('PersonaPersonalityHistory states', () => {
  it('shows the loading line and no list while pending', () => {
    mockQuery({ isPending: true });
    renderHistory();
    expect(screen.getByText(copy.historyTitle)).toBeInTheDocument();
    expect(screen.getByText(copy.historyNote)).toBeInTheDocument();
    expect(screen.getByText(copy.historyLoading)).toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-history-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-history-empty')).not.toBeInTheDocument();
  });

  it('shows the load error and no empty line on failure', () => {
    mockQuery({ isError: true });
    renderHistory();
    expect(screen.getByText(copy.historyLoadError)).toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-history-empty')).not.toBeInTheDocument();
    expect(screen.queryByText(copy.historyLoading)).not.toBeInTheDocument();
  });

  it('shows the empty line when there are no versions', () => {
    mockQuery({ data: { pages: [{ versions: [], nextBefore: null }] } });
    renderHistory();
    expect(screen.getByTestId('persona-personality-history-empty')).toHaveTextContent(copy.historyEmpty);
    expect(screen.queryByTestId('persona-personality-history-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-history-more')).not.toBeInTheDocument();
  });

  it('marks only the newest version current and labels every author and reason kind', () => {
    mockQuery({
      data: {
        pages: [{
          versions: [
            version({ version: 3, author: 'agent', reason: 'agent tweak', markdown: '# Personality\n\n## Tone\n\nbold\n' }),
            version({ version: 2, author: 'migration', restoredFrom: 1, reason: 'ignored' }),
            version({ version: 1, author: 'owner' }),
          ],
          nextBefore: null,
        }],
      },
    });
    renderHistory();
    const current = screen.getByTestId('persona-personality-version-3');
    expect(within(current).getByText('v3')).toBeInTheDocument();
    expect(within(current).getByText(copy.historyCurrent)).toBeInTheDocument();
    expect(within(current).getByText(copy.historyAuthorAgent)).toBeInTheDocument();
    expect(within(current).getByText('agent tweak')).toBeInTheDocument();
    expect(within(current).queryByTestId('persona-personality-rollback-3')).not.toBeInTheDocument();

    const restored = screen.getByTestId('persona-personality-version-2');
    expect(within(restored).getByText(copy.historyAuthorMigration)).toBeInTheDocument();
    expect(within(restored).getByText('Restored v1')).toBeInTheDocument();
    expect(within(restored).queryByText('ignored')).not.toBeInTheDocument();
    expect(within(restored).queryByText(copy.historyCurrent)).not.toBeInTheDocument();

    const first = screen.getByTestId('persona-personality-version-1');
    expect(within(first).getByText(copy.historyAuthorOwner)).toBeInTheDocument();
    expect(within(first).getByText(copy.historyNoReason)).toBeInTheDocument();
    expect(screen.getByTestId('persona-personality-rollback-2')).toBeEnabled();
    expect(screen.getByTestId('persona-personality-rollback-1')).toBeEnabled();
  });

  it('offers restore on every version when the persona has no personality', () => {
    mockQuery({ data: { pages: [{ versions: [version({ version: 2 }), version({ version: 1 })], nextBefore: null }] } });
    renderHistory({ hasPersonality: false });
    expect(screen.queryByText(copy.historyCurrent)).not.toBeInTheDocument();
    expect(screen.getByTestId('persona-personality-rollback-2')).toBeInTheDocument();
    expect(screen.getByTestId('persona-personality-rollback-1')).toBeInTheDocument();
  });

  it('renders list diffs joined and empty values as the empty label', () => {
    mockQuery({
      data: {
        pages: [{
          versions: [
            version({ version: 2, markdown: '# Personality\n\n## Catchphrases\n\n- bora\n- partiu\n' }),
            version({ version: 1, markdown: '# Personality\n' }),
          ],
          nextBefore: null,
        }],
      },
    });
    renderHistory();
    const diff = screen.getByTestId('persona-personality-version-diff-2');
    expect(diff).toHaveTextContent(`Before: ${copy.proposalEmpty}`);
    expect(diff).toHaveTextContent('After: bora, partiu');
    expect(screen.queryByTestId('persona-personality-version-diff-1')).not.toBeInTheDocument();
  });

  it('shows no diff when the older markdown no longer parses', () => {
    mockQuery({
      data: {
        pages: [{
          versions: [
            version({ version: 2, markdown: '# Personality\n\n## Tone\n\nbold\n' }),
            version({ version: 1, markdown: '# Broken\n\nlegacy\n' }),
          ],
          nextBefore: null,
        }],
      },
    });
    renderHistory();
    expect(screen.queryByTestId('persona-personality-version-diff-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('persona-personality-version-2')).toBeInTheDocument();
  });

  it('asks before restoring, cancels without mutating, and reports the saved version', () => {
    const target = version({ version: 1 });
    mockQuery({ data: { pages: [{ versions: [version({ version: 2 }), target], nextBefore: null }] } });
    mutate.mockImplementation((_target: unknown, options: { onSuccess: (result: unknown) => void }) => {
      options.onSuccess({ rollback: { restoredFrom: 1, version: 3 } });
    });
    renderHistory();
    fireEvent.click(screen.getByTestId('persona-personality-rollback-1'));
    expect(screen.getByText('Restore v1? The current version stays in the history.')).toBeInTheDocument();
    fireEvent.click(screen.getByText(copy.rollbackCancel));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('persona-personality-rollback-1')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('persona-personality-rollback-1'));
    fireEvent.click(screen.getByTestId('persona-personality-rollback-confirm-1'));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual(target);
    expect(screen.getByTestId('persona-personality-rollback-done')).toHaveTextContent('Done: v1 is back, saved as v3.');
    expect(screen.queryByText(copy.rollbackError)).not.toBeInTheDocument();
  });

  it('reports a failed restore and clears the done line on the next attempt', () => {
    mockQuery({ data: { pages: [{ versions: [version({ version: 2 }), version({ version: 1 })], nextBefore: null }] } });
    mutate.mockImplementation((_target: unknown, options: { onError: () => void }) => options.onError());
    renderHistory();
    fireEvent.click(screen.getByTestId('persona-personality-rollback-1'));
    fireEvent.click(screen.getByTestId('persona-personality-rollback-confirm-1'));
    expect(screen.getByText(copy.rollbackError)).toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-rollback-done')).not.toBeInTheDocument();
  });

  it('disables restore while writing or while the draft is dirty, with the dirty hint', () => {
    mockQuery({ data: { pages: [{ versions: [version({ version: 2 }), version({ version: 1 })], nextBefore: null }] } });
    vi.mocked(usePersonaPersonalityWriting).mockReturnValue(true);
    const { unmount } = render(
      <PersonaPersonalityHistory personaId={PERSONA_ID} hasPersonality draftDirty={false} />,
    );
    expect(screen.getByTestId('persona-personality-rollback-1')).toBeDisabled();
    expect(screen.queryByTestId('persona-personality-history-dirty')).not.toBeInTheDocument();
    unmount();

    vi.mocked(usePersonaPersonalityWriting).mockReturnValue(false);
    renderHistory({ draftDirty: true });
    expect(screen.getByTestId('persona-personality-history-dirty')).toHaveTextContent(copy.historyDirtyHint);
    expect(screen.getByTestId('persona-personality-rollback-1')).toBeDisabled();
  });

  it('hides the dirty hint when only the current version exists', () => {
    mockQuery({ data: { pages: [{ versions: [version({ version: 1 })], nextBefore: null }] } });
    renderHistory({ draftDirty: true });
    expect(screen.queryByTestId('persona-personality-history-dirty')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-rollback-1')).not.toBeInTheDocument();
  });

  it('loads older versions on demand and disables the button while fetching', () => {
    mockQuery({
      data: { pages: [{ versions: [version({ version: 2 })], nextBefore: 2 }] },
      hasNextPage: true,
    });
    const { rerender } = render(
      <PersonaPersonalityHistory personaId={PERSONA_ID} hasPersonality draftDirty={false} />,
    );
    const more = screen.getByTestId('persona-personality-history-more');
    expect(more).toHaveTextContent(copy.historyLoadMore);
    expect(more).toBeEnabled();
    fireEvent.click(more);
    expect(fetchNextPage).toHaveBeenCalledTimes(1);

    mockQuery({
      data: { pages: [{ versions: [version({ version: 2 })], nextBefore: 2 }] },
      hasNextPage: true,
      isFetchingNextPage: true,
    });
    rerender(<PersonaPersonalityHistory personaId={PERSONA_ID} hasPersonality draftDirty={false} />);
    expect(screen.getByTestId('persona-personality-history-more')).toBeDisabled();
  });

  it('shows the restoring line only while the rollback is pending', () => {
    mockQuery({ data: { pages: [{ versions: [version({ version: 1 })], nextBefore: null }] } });
    mockRollback(true);
    renderHistory();
    expect(screen.getByText(copy.rollbackPending)).toBeInTheDocument();
  });
});
