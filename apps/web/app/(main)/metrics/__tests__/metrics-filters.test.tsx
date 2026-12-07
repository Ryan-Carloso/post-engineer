import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = vi.fn(() => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
    locale: 'en',
    setLocale: vi.fn(),
  }));
  return { useI18n, I18nProvider };
});

import {
  MetricsFilterSheet,
  ActiveFilterChips,
  countActive,
  EMPTY_FILTERS,
  FILTER_ALL,
  type MetricsFilterPatch,
} from '../metrics-filters';

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = () => false;
window.HTMLElement.prototype.setPointerCapture = () => {};
window.HTMLElement.prototype.releasePointerCapture = () => {};

const PROVIDERS = [
  { value: 'youtube', label: 'YouTube' },
  { value: 'instagram', label: 'Instagram' },
];

function renderSheet(filters: MetricsFilterPatch, onApply: (filters: MetricsFilterPatch) => void): void {
  render(
    <MetricsFilterSheet
      filters={filters}
      onApply={onApply}
      providerOptions={PROVIDERS}
    />,
  );
}

async function openSheet(): Promise<void> {
  fireEvent.click(screen.getByText('metrics.filtersButton'));
  await waitFor(() => expect(screen.getByText('metrics.filtersTitle')).toBeInTheDocument());
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('countActive', () => {
  it('counts the network filter, and zero when it is not set', () => {
    expect(countActive({ provider: null })).toBe(0);
    expect(countActive({ provider: 'instagram' })).toBe(1);
  });
});

describe('FILTER_ALL', () => {
  it('is the literal "all"', () => {
    expect(FILTER_ALL).toBe('all');
    expect(EMPTY_FILTERS).toEqual({ provider: null });
  });
});

describe('MetricsFilterSheet', () => {
  it('shows the plain Filters label with no badge when nothing is active', () => {
    renderSheet(EMPTY_FILTERS, vi.fn());
    const button = screen.getByRole('button', { name: 'metrics.filtersButton' });
    expect(button).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-label', 'metrics.filtersButton');
    expect(button).toHaveTextContent('metrics.filtersButton');
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByText('1')).toBeNull();
  });

  it('shows the active count in the badge and the active label with one filter', () => {
    renderSheet({ provider: 'youtube' }, vi.fn());
    const button = screen.getByRole('button', { name: 'metrics.filtersActive {"count":1}' });
    expect(button).toBeInTheDocument();
    expect(button).toHaveTextContent('1');
  });

  it('shows the sheet title and description when opened', async () => {
    renderSheet(EMPTY_FILTERS, vi.fn());
    await openSheet();
    expect(screen.getByText('metrics.filtersTitle')).toBeInTheDocument();
    expect(screen.getByText('metrics.filtersDescription')).toBeInTheDocument();
  });

  it('shows the applied network in the select and offers no persona filter', async () => {
    renderSheet({ provider: 'instagram' }, vi.fn());
    await openSheet();
    expect(screen.queryByText('metrics.filterPersona')).toBeNull();
    expect(screen.getByLabelText('metrics.filterProvider')).toHaveTextContent('Instagram');
  });

  it('selecting a network and applying calls onApply with the provider', async () => {
    const onApply = vi.fn();
    renderSheet(EMPTY_FILTERS, onApply);
    await openSheet();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('metrics.filterProvider'));
    const options = await screen.findAllByRole('option');
    const instagram = options.find((el) => el.textContent === 'Instagram');
    expect(instagram).toBeDefined();
    await user.click(instagram as HTMLElement);
    fireEvent.click(screen.getByText('metrics.filtersApply'));
    expect(onApply).toHaveBeenCalledWith({ provider: 'instagram' });
  });

  it('offers "Todas" in the network select', async () => {
    renderSheet(EMPTY_FILTERS, vi.fn());
    await openSheet();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('metrics.filterProvider'));
    const options = await screen.findAllByRole('option');
    expect(options.some((el) => el.textContent === 'metrics.filterAll')).toBe(true);
  });

  it('Clear resets the draft without applying', async () => {
    const onApply = vi.fn();
    renderSheet({ provider: 'instagram' }, onApply);
    await openSheet();
    fireEvent.click(screen.getByText('metrics.clearFilters'));
    expect(screen.getByLabelText('metrics.filterProvider')).toHaveTextContent('metrics.filterAll');
    fireEvent.click(screen.getByText('metrics.filtersApply'));
    expect(onApply).toHaveBeenCalledWith({ provider: null });
  });

  it('closing without Apply discards the draft', async () => {
    renderSheet({ provider: 'instagram' }, vi.fn());
    await openSheet();
    fireEvent.click(screen.getByText('metrics.clearFilters'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByText('metrics.filtersTitle')).toBeNull());
    await openSheet();
    expect(screen.getByLabelText('metrics.filterProvider')).toHaveTextContent('Instagram');
  });
});

describe('ActiveFilterChips', () => {
  it('removes one filter and clears all', () => {
    const onRemove = vi.fn();
    const onClearAll = vi.fn();
    render(
      <ActiveFilterChips
        filters={[
          { key: 'provider', label: 'Instagram' },
        ]}
        onRemove={onRemove}
        onClearAll={onClearAll}
      />,
    );
    expect(screen.getByText('Instagram')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'metrics.filtersRemoveFilter {"label":"Instagram"}' }));
    expect(onRemove).toHaveBeenCalledWith('provider');
    fireEvent.click(screen.getByText('metrics.clearFilters'));
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });
});
