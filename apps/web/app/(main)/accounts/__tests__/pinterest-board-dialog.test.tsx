import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n/provider';
import { usePinterestBoardDialog } from '@/lib/pinterest-boards';
import type { PublicAccountItem } from '@/lib/providers/registry';
import { chooseOption } from '@/test/choose-option';
import { AccountIssues } from '../account-issues';
import { PinterestBoardDialog } from '../pinterest-board-dialog';

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));

const server: { account: PublicAccountItem; boards: { id: string; name: string }[]; boardsStatus: number; saveStatus: number; createStatus: number } = {
  account: { provider: 'pinterest', recordId: 'r1', providerAccountId: 'pin1', accountName: 'Maker', connectedAt: 0, lastUsed: 0 },
  boards: [],
  boardsStatus: 200,
  saveStatus: 200,
  createStatus: 201,
};
const base = server.account;
const saved: unknown[] = [];
const created: unknown[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function respond(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (String(input) === '/api/account') return json({ authenticated: true, accounts: [server.account] });
  if (init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as { name: string };
    created.push(body);
    if (server.createStatus !== 201) return json({ success: false, error: 'raw server text' }, server.createStatus);
    const board = { id: 'b9', name: body.name };
    server.account = { ...base, defaultBoard: board } as PublicAccountItem;
    return json({ success: true, board }, 201);
  }
  if (init?.method !== 'PUT') return json({ success: server.boardsStatus === 200, boards: server.boards }, server.boardsStatus);
  const body = JSON.parse(String(init.body)) as { boardId: string };
  saved.push(body);
  if (server.saveStatus !== 200) return json({ success: false, error: 'raw server text' }, server.saveStatus);
  const board = server.boards.find(({ id }) => id === body.boardId);
  server.account = { ...base, defaultBoard: board } as PublicAccountItem;
  return json({ success: true, board });
}

function open(onlyIfMissing = true): void {
  usePinterestBoardDialog.getState().open({ accountId: 'pin1', onlyIfMissing });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><I18nProvider><PinterestBoardDialog /></I18nProvider></QueryClientProvider>);
}

beforeEach(() => {
  Object.assign(server, { account: base, boards: [{ id: 'b1', name: 'Receitas' }, { id: 'b2', name: 'Viagens' }], boardsStatus: 200, saveStatus: 200, createStatus: 201 });
  saved.length = 0;
  created.length = 0;
  usePinterestBoardDialog.getState().close();
  vi.stubGlobal('fetch', vi.fn(respond));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PinterestBoardDialog', () => {
  it('saves the chosen board and closes', async () => {
    open();
    const save = await screen.findByRole('button', { name: 'Salvar pasta' });
    expect(save).toBeDisabled();
    await chooseOption('Os Pins desta conta vão para', 'Viagens');
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(saved).toEqual([{ accountId: 'pin1', boardId: 'b2' }]);
    expect(usePinterestBoardDialog.getState().request).toBeNull();
  });

  it('preselects the only board', async () => {
    server.boards = [{ id: 'b1', name: 'Receitas' }];
    open();
    expect(await screen.findByRole('button', { name: 'Salvar pasta' })).toBeEnabled();
  });

  it('warns when the account has no board and checks again after one is created', async () => {
    server.boards = [];
    open();
    expect(await screen.findByTestId('pinterest-no-boards')).toHaveTextContent('Esta conta não tem nenhuma pasta');
    expect(screen.getByRole('link', { name: 'Abrir o Pinterest' })).toHaveAttribute('href', 'https://www.pinterest.com/');
    server.boards = [{ id: 'b3', name: 'Nova' }];
    fireEvent.click(screen.getByRole('button', { name: 'Verificar de novo' }));
    expect(await screen.findByTestId('pinterest-board-select')).toHaveTextContent('Nova');
  });

  it('creates a board from the empty state and closes', async () => {
    server.boards = [];
    open();
    const name = await screen.findByLabelText('Nome da nova pasta');
    expect(name).toHaveValue('Maker');
    fireEvent.change(name, { target: { value: 'Receitas da Maker' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar pasta' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(created).toEqual([{ accountId: 'pin1', name: 'Receitas da Maker' }]);
  });

  it('keeps the dialog open with a readable error when creating fails', async () => {
    server.boards = [];
    server.createStatus = 502;
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Criar pasta' }));
    expect(await screen.findByText('Não foi possível criar a pasta. Tente novamente.')).toBeInTheDocument();
    expect(screen.queryByText('raw server text')).toBeNull();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('says when the boards could not be loaded and tries again', async () => {
    server.boardsStatus = 502;
    open();
    expect(await screen.findByText('Não foi possível carregar as pastas desta conta.')).toBeInTheDocument();
    server.boardsStatus = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByTestId('pinterest-board-select')).toBeInTheDocument();
  });

  it('keeps the dialog open with a readable error when saving fails', async () => {
    server.boards = [{ id: 'b1', name: 'Receitas' }];
    server.saveStatus = 500;
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Salvar pasta' }));
    expect(await screen.findByText('Não foi possível salvar a pasta. Tente novamente.')).toBeInTheDocument();
    expect(screen.queryByText('raw server text')).toBeNull();
  });

  it('does not ask again on reconnect, but opens on request with the current board', async () => {
    server.account = { ...base, defaultBoard: { id: 'b2', name: 'Viagens' } } as PublicAccountItem;
    open();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/account', expect.anything()));
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    open(false);
    expect(await screen.findByTestId('pinterest-board-select')).toHaveTextContent('Viagens');
  });
});

describe('AccountIssues for Pinterest', () => {
  const show = (account: PublicAccountItem): void => {
    render(<I18nProvider><AccountIssues accounts={[account]} /></I18nProvider>);
  };

  it('explains the missing board and opens the choice', () => {
    show(base);
    expect(screen.getByTestId('account-issues')).toHaveTextContent('falta escolher a pasta');
    fireEvent.click(screen.getByRole('button', { name: 'Escolher pasta' }));
    expect(usePinterestBoardDialog.getState().request).toEqual({ accountId: 'pin1', onlyIfMissing: false });
  });

  it('says nothing once the account has a board, and asks for the reconnect first', () => {
    show({ ...base, defaultBoard: { id: 'b1', name: 'Receitas' } } as PublicAccountItem);
    expect(screen.queryByTestId('account-issues')).toBeNull();
    show({ ...base, status: 'error' } as PublicAccountItem);
    expect(screen.queryByRole('button', { name: 'Escolher pasta' })).toBeNull();
  });
});
