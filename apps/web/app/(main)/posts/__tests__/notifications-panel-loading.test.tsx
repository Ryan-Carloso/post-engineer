import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { NotificationsPanel } from '../notifications-panel';

const failedSlot = {
  id: 's1',
  scheduleId: 'sch1',
  slotAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  status: 'failed',
  title: 'Broken post',
  schedule: { personaId: 'p1', providers: ['youtube'], accountIds: ['a'] },
};

const requests: string[] = [];

function bodyFor(path: string): unknown {
  if (path === '/api/persona/list') {
    return { authenticated: true, personas: [{ id: 'p1', name: 'Viva Leve', createdAt: '2026-01-01T00:00:00Z' }] };
  }
  if (path === '/api/comment-notices') return { success: true, notices: [] };
  if (path === '/api/schedule/status') return { success: true, slots: [failedSlot], dismissals: [] };
  throw new Error(`Unexpected request: ${path}`);
}

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = new URL(input, 'http://localhost').pathname;
    requests.push(path);
    return new Response(JSON.stringify(bodyFor(path)), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NotificationsPanel loading', () => {
  it('counts the problems without loading the personas, then names them once opened', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <I18nProvider>
        <QueryClientProvider client={client}><NotificationsPanel /></QueryClientProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('notifications-badge')).toHaveTextContent('1'));
    expect(requests).not.toContain('/api/persona/list');

    fireEvent.click(screen.getByTestId('notifications-trigger'));
    expect(await screen.findByText('Viva Leve')).toBeInTheDocument();
    expect(requests).toContain('/api/persona/list');
  });
});
