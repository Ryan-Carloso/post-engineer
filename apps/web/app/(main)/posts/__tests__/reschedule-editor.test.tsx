import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const { mutateMock } = vi.hoisted(() => ({ mutateMock: vi.fn() }));

vi.mock('@/lib/api-slot-reschedule', () => ({
  useRescheduleSlotMutation: () => ({ mutate: mutateMock, isPending: false, isError: false }),
}));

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

import { RescheduleEditor } from '../reschedule-editor';
import { utcToZonedInputValue } from '@/lib/timezone';

const SLOT_ID = 'slot-1';
const SLOT_AT = '2026-12-05T15:00:00.000Z';
const MOUNT_TIME = new Date('2026-11-28T12:00:00.000Z');

function renderEditor(timezone = 'UTC', extra: { onFailed?: () => void; initialError?: boolean } = {}) {
  const onDone = vi.fn();
  const rendered = render(
    <RescheduleEditor
      slotId={SLOT_ID}
      slotAt={SLOT_AT}
      timezone={timezone}
      onDone={onDone}
      onCancel={vi.fn()}
      onFailed={extra.onFailed}
      initialError={extra.initialError}
    />,
  );
  return { ...rendered, onDone };
}

function boundsAt(now: Date, timezone: string) {
  return {
    min: utcToZonedInputValue(new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString(), timezone),
    max: utcToZonedInputValue(new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(), timezone),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(MOUNT_TIME);
  mutateMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('RescheduleEditor', () => {
  it('starts the draft from the slot time', () => {
    renderEditor();
    const input = screen.getByLabelText('posts.reschedule') as HTMLInputElement;
    expect(input.value).toBe(utcToZonedInputValue(SLOT_AT, 'UTC'));
  });

  it('bounds the input between 3 hours and 30 days ahead of the mount time', () => {
    renderEditor();
    const input = screen.getByLabelText('posts.reschedule') as HTMLInputElement;
    const expected = boundsAt(MOUNT_TIME, 'UTC');
    expect(input.min).toBe(expected.min ?? '');
    expect(input.max).toBe(expected.max ?? '');
  });

  it('keeps the bounds anchored to the mount time when the timezone changes', () => {
    const { rerender } = renderEditor('UTC');
    const input = screen.getByLabelText('posts.reschedule') as HTMLInputElement;
    expect(input.min).toBe(boundsAt(MOUNT_TIME, 'UTC').min ?? '');
    vi.setSystemTime(new Date(MOUNT_TIME.getTime() + 10 * 60 * 1000));
    rerender(
      <RescheduleEditor
        slotId={SLOT_ID}
        slotAt={SLOT_AT}
        timezone="America/Sao_Paulo"
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const expected = boundsAt(MOUNT_TIME, 'America/Sao_Paulo');
    expect(input.min).toBe(expected.min ?? '');
    expect(input.max).toBe(expected.max ?? '');
  });

  it('closes immediately on save without waiting for the mutation to settle', () => {
    mutateMock.mockImplementation(() => undefined);
    const { onDone } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));
    expect(mutateMock).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('reports the failure through onFailed when the mutation errors', () => {
    mutateMock.mockImplementation((_variables: unknown, options?: { onError?: (error: Error) => void }) => {
      options?.onError?.(new Error('boom'));
    });
    const onFailed = vi.fn();
    const { onDone } = renderEditor('UTC', { onFailed });
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it('shows the save error when reopened with initialError', () => {
    renderEditor('UTC', { initialError: true });
    expect(screen.getByText('posts.rescheduleError')).toBeInTheDocument();
  });

  it('does not show the save error on a fresh editor', () => {
    renderEditor();
    expect(screen.queryByText('posts.rescheduleError')).not.toBeInTheDocument();
  });

  it('clears a reopened save error when saving again', () => {
    mutateMock.mockImplementation(() => undefined);
    renderEditor('UTC', { initialError: true });
    expect(screen.getByText('posts.rescheduleError')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));
    expect(screen.queryByText('posts.rescheduleError')).not.toBeInTheDocument();
  });

  it('shows the save error when the mutation fails, even without onFailed', () => {
    mutateMock.mockImplementation((_variables: unknown, options?: { onError?: (error: Error) => void }) => {
      options?.onError?.(new Error('boom'));
    });
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));
    expect(screen.getByText('posts.rescheduleError')).toBeInTheDocument();
  });
});
