import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { PersonaDateRange, type DayRange } from '../persona-date-range';

const onChange = vi.fn<(range: DayRange) => void>();

function show(value: DayRange | null = null): void {
  render(<I18nProvider><PersonaDateRange value={value} onChange={onChange} dayLabel={(date) => date} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button'));
}

function day(year: number, month: number, date: number): HTMLElement {
  const label = new Date(year, month - 1, date).toLocaleDateString();
  const button = document.querySelector<HTMLElement>(`[data-day="${label}"]`);
  if (button === null) throw new Error(`day ${label} not shown`);
  return button;
}

function previousMonth(times: number): void {
  for (let count = 0; count < times; count += 1) {
    fireEvent.click(screen.getByRole('button', { name: /mês anterior/i }));
  }
}

function nextMonth(times: number): void {
  for (let count = 0; count < times; count += 1) {
    fireEvent.click(screen.getByRole('button', { name: /próximo mês/i }));
  }
}

function calendar(): Element | null {
  return document.querySelector('[data-slot="calendar"]');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T12:00:00.000Z') });
  onChange.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('PersonaDateRange', () => {
  it('reports the first and last day in order and closes the calendar', () => {
    show();
    expect(screen.getByText('Escolha o primeiro dia.')).toBeVisible();
    fireEvent.click(day(2026, 12, 3));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(day(2026, 12, 20));
    expect(onChange.mock.calls).toEqual([[{ from: '2026-12-03', to: '2026-12-20' }]]);
    expect(calendar()).toBeNull();
  });

  it('puts the days in order when the last one is picked first', () => {
    show();
    fireEvent.click(day(2026, 12, 20));
    fireEvent.click(day(2026, 12, 3));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-12-03', to: '2026-12-20' });
  });

  it('accepts one single day', () => {
    show();
    fireEvent.click(day(2026, 12, 20));
    fireEvent.click(day(2026, 12, 20));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-12-20', to: '2026-12-20' });
  });

  it('allows today and refuses the days after it', () => {
    show();
    expect(day(2026, 12, 28)).toBeEnabled();
    expect(day(2026, 12, 29)).toBeDisabled();
    fireEvent.click(day(2026, 12, 29));
    expect(screen.getByText('Escolha o primeiro dia.')).toBeVisible();
  });

  it('allows at most 90 days before the first day picked', () => {
    show();
    fireEvent.click(day(2026, 12, 28));
    previousMonth(2);
    expect(day(2026, 10, 1)).toBeEnabled();
    expect(day(2026, 9, 30)).toBeEnabled();
    expect(day(2026, 9, 29)).toBeDisabled();
  });

  it('allows at most 90 days after the first day picked', () => {
    show();
    previousMonth(6);
    fireEvent.click(day(2026, 6, 1));
    nextMonth(2);
    expect(day(2026, 8, 29)).toBeEnabled();
    expect(day(2026, 8, 30)).toBeDisabled();
  });

  it('opens on the applied dates, marks them, and shows only the new first day once one is picked', () => {
    show({ from: '2026-10-05', to: '2026-10-09' });
    const trigger = screen.getByText('2026-10-05 – 2026-10-09');
    expect(trigger).toHaveAttribute('aria-pressed', 'true');
    expect(day(2026, 10, 5)).toHaveAttribute('data-range-start', 'true');
    expect(day(2026, 10, 9)).toHaveAttribute('data-range-end', 'true');
    fireEvent.click(day(2026, 10, 20));
    expect(day(2026, 10, 5)).toHaveAttribute('data-range-start', 'false');
    expect(day(2026, 10, 20)).toHaveAttribute('data-selected-single', 'true');
  });

  it('forgets a half-made choice when the calendar is closed', () => {
    show();
    fireEvent.click(day(2026, 12, 3));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(calendar()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Escolher datas' }));
    expect(screen.getByText('Escolha o primeiro dia.')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
  });
});
