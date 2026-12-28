import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const push = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  usePathname: () => '/personas/p-1',
  useRouter: () => ({ push, back: vi.fn() }),
}));
vi.mock('../persona-metrics-panel', () => ({ PersonaMetricsPanel: () => <section data-testid="results" /> }));
vi.mock('../../../persona/persona-whop-section', () => ({ PersonaWhopSection: () => <section data-testid="whop-section" /> }));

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

async function openSettings(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
}

async function rename(name: string): Promise<void> {
  await openSettings();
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
    if (input === '/api/persona/list') return listOk ? json({ authenticated: true, personas: [{ id: 'p-1', name, createdAt: '2026-01-01T12:00:00Z', boundAccounts: BOUND }] }) : json({}, 400);
    if (method === 'GET') return json({ success: true, counts: { schedules: 0, upcomingSlots: 0, publishedSlots: 0, failedSlots: 0 } });
    if (init?.body instanceof FormData) name = String(init.body.get('name'));
    return json({ success: true });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaKit', () => {
  it('opens on the results, with the settings one click away', async () => {
    show();
    expect(await screen.findByTestId('persona-kit-name')).toHaveTextContent('Emma');
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.getByTestId('results')).toBeVisible();
    expect(screen.queryByTestId('accounts-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bible-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-profile')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-voice')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-whop')).not.toBeInTheDocument();
    expect(screen.getByText('1 rede conectada')).toBeVisible();
    expect(screen.queryByLabelText(/^Nome/)).not.toBeInTheDocument();
    await openSettings();
    expect(await screen.findByLabelText(/^Nome/)).toHaveValue('Emma');
    expect(screen.queryByTestId('results')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ver resultados' }));
    expect(screen.getByTestId('results')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Canais' })).toHaveAttribute('href', '/personas');
  });

  it('edits only the name, photo and AI label, and leaves the networks to the list', async () => {
    show();
    await openSettings();
    expect(await screen.findByText(/Criada em 1 de jan\. de 2026/)).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toEqual([screen.getByLabelText(/^Nome/)]);
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Deletar persona' })).toBeVisible();
    expect(screen.getByText('1 rede conectada')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Gerenciar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'youtube' })).not.toBeInTheDocument();
  });

  it('picks, shows and removes a new photo in the profile', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:photo', revokeObjectURL: () => undefined }));
    show();
    await openSettings();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error('no photo input');
    fireEvent.change(input, { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [new File(['x'], 'emma.png', { type: 'image/png' })] } });
    expect(await screen.findByText('emma.png')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await screen.findByTestId('persona-save-bar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));
    expect(screen.queryByText('emma.png')).not.toBeInTheDocument();
  });

  it('asks to save only once something changed, and confirms the save in place', async () => {
    show();
    await screen.findByTestId('persona-kit');
    await waitFor(() => expect(screen.queryByTestId('persona-save-bar')).not.toBeInTheDocument());
    await rename('Emma Rose');
    const bar = await screen.findByTestId('persona-save-bar');
    expect(screen.queryByRole('button', { name: 'Ver resultados' })).not.toBeInTheDocument();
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
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(requests.filter((request) => !request.startsWith('GET'))).toEqual([]);
  });

  it('blocks the save in place when the name is cleared in the header', async () => {
    show();
    await screen.findByTestId('persona-kit');
    await rename('');
    const bar = await screen.findByTestId('persona-save-bar');
    fireEvent.click(within(bar).getByRole('button', { name: 'Salvar alterações' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(requests.filter((request) => !request.startsWith('GET'))).toEqual([]);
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

  it('deletes only after the name is typed, then returns to the list', async () => {
    show();
    await openSettings();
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
    await openSettings();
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
