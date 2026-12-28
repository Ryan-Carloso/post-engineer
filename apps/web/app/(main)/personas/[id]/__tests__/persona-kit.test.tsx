import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('next/navigation', () => ({
  usePathname: () => '/personas/p-1',
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));
vi.mock('../persona-metrics-panel', () => ({ PersonaMetricsPanel: () => <section data-testid="results" /> }));
vi.mock('../../../persona/persona-whop-section', () => ({ PersonaWhopSection: () => <section data-testid="whop-section" /> }));

import { I18nProvider } from '@/lib/i18n/provider';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { PersonaKit } from '../persona-kit';

const BOUND = { ...emptyPersonaDefaultAccounts(), youtube: ['yt-1'] };

let listOk: boolean;

function show(personaId = 'p-1', openWhop = false): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider><PersonaKit personaId={personaId} openWhop={openWhop} /></I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  listOk = true;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    JSON.stringify(listOk ? { authenticated: true, personas: [{ id: 'p-1', name: 'Emma', createdAt: '2026-01-01T12:00:00Z', boundAccounts: BOUND }] } : {}),
    { status: listOk ? 200 : 400, headers: { 'content-type': 'application/json' } },
  )));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaKit', () => {
  it('shows only the results, with nothing to edit or delete', async () => {
    show();
    expect(await screen.findByTestId('persona-kit-name')).toHaveTextContent('Emma');
    expect(screen.getByTestId('results')).toBeVisible();
    expect(screen.getByText('1 rede conectada')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-whop')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Canais' })).toHaveAttribute('href', '/personas');
  });

  it('opens the Whop disclosure and scrolls to it when asked', async () => {
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    show('p-1', true);
    await screen.findByTestId('persona-kit');
    expect(screen.getByTestId('persona-whop')).toHaveAttribute('open');
    expect(screen.getByTestId('whop-section')).toBeVisible();
    expect(screen.queryByTestId('results')).not.toBeInTheDocument();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it('says so when the persona does not exist', async () => {
    show('missing');
    expect(await screen.findByTestId('persona-kit-not-found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Canais' })).toHaveAttribute('href', '/personas');
  });

  it('offers a retry when the persona cannot be loaded', async () => {
    listOk = false;
    show();
    const retry = await screen.findByRole('button');
    listOk = true;
    fireEvent.click(retry);
    expect(await screen.findByTestId('persona-kit-name')).toHaveTextContent('Emma');
  });
});
