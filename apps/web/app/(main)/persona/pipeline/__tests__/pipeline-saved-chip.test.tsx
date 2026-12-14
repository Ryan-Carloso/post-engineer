import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { PipelineSavedChip } from '../pipeline-saved-chip';
import { formatSince } from '../pipeline-relative-time';

function label(seconds: number): string {
  return seconds < 5 ? 'saved · just now' : `saved · ${formatSince(seconds)} ago`;
}

describe('formatSince', () => {
  it('keeps the short frame units from seconds to days', () => {
    expect(formatSince(2)).toBe('2s');
    expect(formatSince(59)).toBe('59s');
    expect(formatSince(60)).toBe('1min');
    expect(formatSince(3600)).toBe('1h');
    expect(formatSince(86400)).toBe('1d');
  });
});

describe('PipelineSavedChip', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts the saved time up instead of showing a frozen label', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    render(<PipelineSavedChip savedAt={Date.now()} label={label} />);
    expect(screen.getByTestId('pipeline-save-status')).toHaveTextContent('saved · just now');
    act(() => {
      vi.advanceTimersByTime(12_000);
    });
    expect(screen.getByTestId('pipeline-save-status')).toHaveTextContent('saved · 12s ago');
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByTestId('pipeline-save-status')).toHaveTextContent('saved · 1min ago');
  });

  it('clamps a future save time to zero seconds', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    render(<PipelineSavedChip savedAt={Date.now() + 30_000} label={(seconds) => `s=${seconds}`} />);
    expect(screen.getByTestId('pipeline-save-status')).toHaveTextContent('s=0');
  });
});
