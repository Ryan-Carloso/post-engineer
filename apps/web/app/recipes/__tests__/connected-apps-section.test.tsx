import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) =>
      vars === undefined ? key : `${key}:${JSON.stringify(vars)}`,
    locale: 'pt',
    setLocale: vi.fn(),
  }),
}));

import ConnectedAppsSection from '../components/connected-apps-section';

const APP = {
  clientId: 'mcp_client_1',
  name: 'ChatGPT',
  hosts: ['chatgpt.com'],
  lastAccessAt: '2026-12-20T12:00:00.000Z',
};
const OTHER = { ...APP, clientId: 'mcp_client_2', name: 'Grok', hosts: [] };

const fetchMock = vi.fn();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConnectedAppsSection />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ConnectedAppsSection', () => {
  it('renders nothing when no app is connected', async () => {
    fetchMock.mockResolvedValue(json({ success: true, apps: [] }));
    const { container } = renderSection();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/connected-apps'));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('lists each app with its address and disconnects only after confirmation', async () => {
    let apps = [APP, OTHER];
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/connected-apps') return json({ success: true, apps });
      apps = [OTHER];
      return json({ success: true, disconnected: true });
    });
    renderSection();
    expect(await screen.findByText('ChatGPT')).toBeInTheDocument();
    expect(screen.getByText('chatgpt.com')).toBeInTheDocument();

    const button = screen.getByRole('button', { name: 'connectedApps.disconnectAria:{"name":"ChatGPT"}' });
    fireEvent.click(button);
    expect(screen.getByTestId('confirm-dialog-detail')).toHaveTextContent('chatgpt.com');
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(button);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(screen.queryByText('ChatGPT')).not.toBeInTheDocument());
    expect(screen.getByText('Grok')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/connected-apps/disconnect',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ clientId: 'mcp_client_1' }) }),
    );
  });

  it('keeps the app listed and says so when disconnecting fails', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/connected-apps' ? json({ success: true, apps: [APP] }) : json({ success: false }, 500),
    );
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: /disconnectAria/ }));
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    expect(await screen.findByTestId('disconnect-app-error')).toHaveTextContent('connectedApps.disconnectError');
    expect(screen.getByText('ChatGPT')).toBeInTheDocument();
    expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['a failed answer', () => json({ success: false }, 500)],
    ['an unexpected answer', () => json({ success: true, apps: [{ clientId: 1 }] })],
  ])('offers a retry after %s', async (_name, answer) => {
    fetchMock.mockResolvedValueOnce(answer());
    fetchMock.mockResolvedValue(json({ success: true, apps: [APP] }));
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'connectedApps.retry' }));
    expect(await screen.findByText('ChatGPT')).toBeInTheDocument();
  });
});
