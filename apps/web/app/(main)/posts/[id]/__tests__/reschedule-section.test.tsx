import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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

import { RescheduleSection } from '../reschedule-section';

const SLOT = {
  id: 'slot-1',
  status: 'ready',
  slotAt: '2030-06-01T10:00:00.000Z',
  retry: null,
} as unknown as SlotDetailPayload['slot'];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <RescheduleSection slot={SLOT} timezone="UTC" publishMode="scheduled" />
    </QueryClientProvider>,
  );
}

function openEditor() {
  fireEvent.click(screen.getByRole('button', { name: 'posts.reschedule' }));
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RescheduleSection', () => {
  it('opens the editor without a save error', () => {
    renderSection();
    openEditor();

    expect(screen.getByLabelText('posts.reschedule')).toBeInTheDocument();
    expect(screen.queryByText('posts.rescheduleError')).not.toBeInTheDocument();
  });

  it('closes immediately on save and stays closed when the mutation succeeds', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockReturnValue(pending.promise);
    renderSection();
    openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));

    expect(screen.queryByLabelText('posts.reschedule')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'posts.reschedule' })).toBeInTheDocument();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    pending.resolve({
      ok: true,
      json: async () => ({ success: true, slotAt: '2030-06-01T10:00:00.000Z' }),
    } as Response);
    await waitFor(() => expect(screen.queryByText('posts.rescheduleError')).not.toBeInTheDocument());
    expect(screen.queryByLabelText('posts.reschedule')).not.toBeInTheDocument();
  });

  it('reopens with the save error when the mutation fails after the editor closed', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockReturnValue(pending.promise);
    renderSection();
    openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));

    expect(screen.queryByLabelText('posts.reschedule')).not.toBeInTheDocument();

    pending.reject(new Error('network down'));
    expect(await screen.findByText('posts.rescheduleError')).toBeInTheDocument();
    expect(screen.getByLabelText('posts.reschedule')).toBeInTheDocument();
  });

  it('shows the save error when the failure arrives while the editor is already reopened', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockReturnValue(pending.promise);
    renderSection();
    openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));

    expect(screen.queryByLabelText('posts.reschedule')).not.toBeInTheDocument();
    openEditor();
    expect(screen.queryByText('posts.rescheduleError')).not.toBeInTheDocument();

    pending.reject(new Error('network down'));
    expect(await screen.findByText('posts.rescheduleError')).toBeInTheDocument();
  });

  it('closes on cancel and reopens without a save error', () => {
    renderSection();
    openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'posts.cancel' }));

    expect(screen.queryByLabelText('posts.reschedule')).not.toBeInTheDocument();

    openEditor();
    expect(screen.queryByText('posts.rescheduleError')).not.toBeInTheDocument();
  });
});
