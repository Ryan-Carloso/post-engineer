import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { RouteLoading } from '../route-loading';

describe('RouteLoading', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stays blank on quick loads and shows the shared localized label after the delay', () => {
    render(
      <I18nProvider>
        <RouteLoading />
      </I18nProvider>,
    );
    expect(screen.queryByRole('status')).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('status')).toHaveTextContent(/\S/);
  });
});
