import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { SlotDetailPayload } from '@/lib/api';

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  return {
    useI18n: () => ({ t, locale: 'en', setLocale: vi.fn() }),
    I18nProvider,
  };
});

vi.mock('../../reschedule-editor', () => ({
  RescheduleEditor: ({
    onDone,
    onCancel,
    onFailed,
    initialError = false,
  }: {
    onDone: () => void;
    onCancel: () => void;
    onFailed?: () => void;
    initialError?: boolean;
  }) => (
    <div data-testid="reschedule-editor" data-initial-error={String(initialError)}>
      <button type="button" data-testid="editor-done" onClick={onDone}>
        done
      </button>
      <button type="button" data-testid="editor-cancel" onClick={onCancel}>
        cancel
      </button>
      <button type="button" data-testid="editor-failed" onClick={() => onFailed?.()}>
        failed
      </button>
    </div>
  ),
}));

import { RescheduleSection } from '../reschedule-section';

const SLOT = {
  id: 'slot-1',
  status: 'ready',
  slotAt: '2030-06-01T10:00:00.000Z',
  retry: null,
} as unknown as SlotDetailPayload['slot'];

function renderSection() {
  return render(<RescheduleSection slot={SLOT} timezone="UTC" publishMode="scheduled" />);
}

function openEditor() {
  fireEvent.click(screen.getByRole('button', { name: 'posts.reschedule' }));
}

afterEach(() => {
  cleanup();
});

describe('RescheduleSection', () => {
  it('opens the editor without a save error', () => {
    renderSection();
    openEditor();

    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'false');
  });

  it('closes on done and reopens without a save error', () => {
    renderSection();
    openEditor();
    fireEvent.click(screen.getByTestId('editor-done'));

    expect(screen.queryByTestId('reschedule-editor')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'posts.reschedule' })).toBeInTheDocument();

    openEditor();
    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'false');
  });

  it('closes on cancel and reopens without a save error', () => {
    renderSection();
    openEditor();
    fireEvent.click(screen.getByTestId('editor-cancel'));

    expect(screen.queryByTestId('reschedule-editor')).not.toBeInTheDocument();

    openEditor();
    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'false');
  });

  it('keeps the editor open with the save error after a failed save', () => {
    renderSection();
    openEditor();
    fireEvent.click(screen.getByTestId('editor-failed'));

    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'true');
  });

  it('clears the save error when cancelling after a failed save', () => {
    renderSection();
    openEditor();
    fireEvent.click(screen.getByTestId('editor-failed'));
    fireEvent.click(screen.getByTestId('editor-cancel'));

    expect(screen.queryByTestId('reschedule-editor')).not.toBeInTheDocument();

    openEditor();
    expect(screen.getByTestId('reschedule-editor')).toHaveAttribute('data-initial-error', 'false');
  });
});
