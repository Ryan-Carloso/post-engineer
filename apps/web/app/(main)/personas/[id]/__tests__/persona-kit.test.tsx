import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const push = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  usePathname: () => '/personas/p-1',
  useRouter: () => ({ push, back: vi.fn() }),
}));
vi.mock('../persona-results', () => ({ PersonaResults: () => <section data-testid="results" /> }));
vi.mock('../../../persona/persona-sections', () => ({ PersonaBibleSection: () => <section data-testid="bible-section" /> }));
vi.mock('../../../persona/persona-whop-section', () => ({ PersonaWhopSection: () => <section data-testid="whop-section" /> }));
vi.mock('../../../persona/persona-publishing-accounts-section', () => ({
  PersonaPublishingAccountsSection: () => <section data-testid="accounts-section" />,
}));

import { I18nProvider } from '@/lib/i18n/provider';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { usePersonaStore } from '@/lib/store';
import { PersonaKit } from '../persona-kit';

const BOUND = { ...emptyPersonaDefaultAccounts(), youtube: ['yt-1'] };

let requests: string[];
let listOk: boolean;

function show(personaId = 'p-1', openWhop = false): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider><PersonaKit personaId={personaId} openWhop={openWhop} /></I18nProvider>
    </QueryClientProvider>,
  );
}

async function rename(name: string): Promise<void> {
  const field = await screen.findByLabelText(/^Nome/);
  fireEvent.change(field, { target: { value: name } });
}

beforeEach(() => {
  push.mockClear();
  requests = [];
  listOk = true;
  const store = usePersonaStore.getState();
  store.resetForm();
  store.setPublishingAccounts(BOUND);
  store.setLoadedPublishingAccounts(BOUND);
  store.setPublishingAccountsLoaded(true);
  let name = 'Emma';
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push(`${method} ${input}`);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (input === '/api/persona/list') return listOk ? json({ authenticated: true, personas: [{ id: 'p-1', name, createdAt: '2026-01-01' }] }) : json({}, 400);
    if (method === 'GET') return json({ success: true, counts: { schedules: 0, upcomingSlots: 0, publishedSlots: 0, failedSlots: 0 } });
    if (init?.body instanceof FormData) name = String(init.body.get('name'));
    return json({ success: true });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaKit', () => {
  it('keeps the whole persona on one page, with the rare settings folded', async () => {
    show();
    expect(await screen.findByTestId('persona-kit-name')).toHaveTextContent('Emma');
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.getByTestId('results')).toBeVisible();
    expect(screen.getByTestId('accounts-section')).toBeVisible();
    for (const id of ['persona-profile', 'persona-voice', 'persona-whop']) expect(screen.getByTestId(id)).not.toHaveAttribute('open');
    expect(screen.getByRole('link', { name: 'Canais' })).toHaveAttribute('href', '/personas');
  });

  it('asks to save only once something changed, and confirms the save in place', async () => {
    show();
    await screen.findByTestId('persona-kit');
    await waitFor(() => expect(screen.queryByTestId('persona-save-bar')).not.toBeInTheDocument());
    await rename('Emma Rose');
    const bar = await screen.findByTestId('persona-save-bar');
    fireEvent.click(within(bar).getByRole('button', { name: 'Salvar alterações' }));
    expect(await screen.findByTestId('persona-kit-saved')).toBeInTheDocument();
    expect(screen.queryByTestId('persona-save-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('persona-kit-name')).toHaveTextContent('Emma Rose');
    expect(push).not.toHaveBeenCalled();
  });

  it('refuses to save without a network and says why in the bar', async () => {
    show();
    await screen.findByTestId('persona-kit');
    act(() => usePersonaStore.getState().setPublishingAccounts(emptyPersonaDefaultAccounts()));
    const bar = await screen.findByTestId('persona-save-bar');
    fireEvent.click(within(bar).getByRole('button', { name: 'Salvar alterações' }));
    expect(await within(bar).findByRole('alert')).toBeInTheDocument();
    expect(requests.filter((request) => !request.startsWith('GET'))).toEqual([]);
  });

  it('opens the profile when the name is what blocks the save', async () => {
    show();
    await screen.findByTestId('persona-kit');
    await rename('');
    fireEvent.click(within(await screen.findByTestId('persona-save-bar')).getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(screen.getByTestId('persona-profile')).toHaveAttribute('open'));
  });

  it('opens the Whop disclosure and scrolls to it when asked', async () => {
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    show('p-1', true);
    await screen.findByTestId('persona-kit');
    expect(screen.getByTestId('persona-whop')).toHaveAttribute('open');
    expect(screen.getByTestId('persona-profile')).not.toHaveAttribute('open');
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it('deletes only after the name is typed, then returns to the list', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Deletar persona' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    const field = await dialog.findByRole('textbox');
    const confirm = dialog.getAllByRole('button').find((button) => button.hasAttribute('disabled'));
    if (confirm === undefined) throw new Error('the delete button starts enabled');
    fireEvent.change(field, { target: { value: 'Emma' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/personas'));
    expect(requests.some((request) => request.startsWith('DELETE'))).toBe(true);
  });

  it('deletes nothing when the dialog is closed', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Deletar persona' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(requests.some((request) => request.startsWith('DELETE'))).toBe(false);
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
