import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n/provider';
import { accountI18nEn } from '@/lib/i18n/locales/en/account';
import { accountI18nPt as copy } from '@/lib/i18n/locales/pt/account';

const h = vi.hoisted(() => ({
  session: { data: undefined as unknown },
  signOut: vi.fn(),
  reset: vi.fn(),
  assign: vi.fn(),
  expired: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ useSessionQuery: () => h.session }));
vi.mock('@/lib/supabase/client', () => ({ createSupabaseClient: () => ({ auth: { signOut: h.signOut } }) }));
vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: h.expired }));
vi.mock('posthog-js', () => ({ default: { reset: h.reset } }));

import { DeleteAccountSection } from '../delete-account-section';

const EMAIL = 'ana@example.com';
const fetchMock = vi.fn();
let queryClient: QueryClient;

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const emailField = () => screen.getByLabelText(`Digite ${EMAIL} para confirmar`);
const confirmButton = () => screen.getByTestId('delete-account-confirm');
const dialog = () => screen.queryByRole('alertdialog');
const sentBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));

function open(): void {
  render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <DeleteAccountSection />
      </QueryClientProvider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByTestId('delete-account-open'));
}

function submit(): void {
  open();
  fireEvent.change(emailField(), { target: { value: EMAIL } });
  fireEvent.click(confirmButton());
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  queryClient = new QueryClient();
  h.session.data = { id: 'user-1', email: EMAIL };
  h.signOut.mockResolvedValue({ error: null });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { ...window.location, assign: h.assign });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DeleteAccountSection', () => {
  it.each([[undefined], [{ id: 'user-1' }], [{ id: 'user-1', email: '' }]])('shows nothing without an account email', (data) => {
    h.session.data = data;
    render(
      <I18nProvider>
        <QueryClientProvider client={queryClient}>
          <DeleteAccountSection />
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(screen.queryByTestId('delete-account-open')).not.toBeInTheDocument();
  });

  it('stays out of the server render when the session is already cached', () => {
    const html = renderToString(
      <I18nProvider>
        <QueryClientProvider client={queryClient}>
          <DeleteAccountSection />
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(html).not.toContain('delete-account-open');
  });

  it('says what goes and what stays, and closes without a request', () => {
    open();
    expect(dialog()).toHaveAccessibleName(copy.deleteTitle);
    expect(dialog()).toHaveAccessibleDescription(`${copy.deleteGone} ${copy.deleteStays} ${copy.deleteSeat}`);
    fireEvent.click(screen.getByRole('button', { name: copy.deleteCancel }));
    expect(dialog()).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('delete-account-open'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(dialog()).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enables the button only for the account email', () => {
    open();
    expect(confirmButton()).toBeDisabled();
    fireEvent.change(emailField(), { target: { value: 'bia@example.com' } });
    expect(confirmButton()).toBeDisabled();
    fireEvent.change(emailField(), { target: { value: 'ANA@example.com' } });
    expect(confirmButton()).toBeEnabled();
    expect(confirmButton()).toHaveTextContent(copy.deleteConfirm);
  });

  it('cannot be closed or sent twice while deleting', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    submit();
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).toHaveTextContent(copy.deletePending);
    expect(screen.getByRole('status')).toHaveTextContent(copy.deletePendingHint);
    expect(emailField()).toBeDisabled();
    expect(screen.getByRole('button', { name: copy.deleteCancel })).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(confirmButton());
    expect(dialog()).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps asking until the deletion ends, then clears the browser and leaves', async () => {
    queryClient.setQueryData(['personas'], ['p1']);
    fetchMock.mockResolvedValueOnce(reply(202)).mockResolvedValueOnce(reply(200));
    submit();
    await waitFor(() => expect(h.assign).toHaveBeenCalledExactlyOnceWith('/login'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/delete', expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(sentBodies()).toEqual(Array.from({ length: 2 }, () => ({ email: EMAIL, leaveScheduledOnNetworks: false })));
    expect(queryClient.getQueryData(['personas'])).toBeUndefined();
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(h.reset).toHaveBeenCalledOnce();
    expect(confirmButton()).toHaveTextContent(copy.deletePending);
  });

  it('leaves the page even when the local sign-out fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    h.signOut.mockRejectedValue(new Error('offline'));
    fetchMock.mockResolvedValue(reply(200));
    submit();
    await waitFor(() => expect(h.assign).toHaveBeenCalledWith('/login'));
    expect(warn).toHaveBeenCalled();
  });

  it('asks again before leaving posts scheduled on the networks', async () => {
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'ACCOUNT_DELETE_SCHEDULED_ON_NETWORKS', networks: ['YouTube', 'Fanvue'] }));
    fetchMock.mockResolvedValueOnce(reply(200));
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('YouTube, Fanvue');
    expect(confirmButton()).toHaveTextContent(copy.deleteAnyway);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(confirmButton());
    await waitFor(() => expect(h.assign).toHaveBeenCalledWith('/login'));
    expect(sentBodies().map((body) => body.leaveScheduledOnNetworks)).toEqual([false, true]);
  });

  it('sends an old session to sign in again and back to the profile', async () => {
    fetchMock.mockResolvedValue(reply(403, { code: 'RECENT_SIGN_IN_REQUIRED' }));
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.deleteSignIn);
    expect(screen.queryByTestId('delete-account-confirm')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('delete-account-sign-in'));
    await waitFor(() => expect(h.assign).toHaveBeenCalledWith('/login?next=/account'));
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it.each([
    ['a post is publishing', () => reply(409, { code: 'ACCOUNT_DELETE_PUBLISHING' }), copy.deletePublishing],
    ['the request is refused', () => reply(429, { code: 'RATE_LIMITED' }), copy.deleteRefused],
    ['the refusal is unreadable', () => new Response('nope', { status: 400 }), copy.deleteRefused],
    ['the networks are missing', () => reply(409, { code: 'ACCOUNT_DELETE_SCHEDULED_ON_NETWORKS' }), copy.deleteRefused],
    ['a step fails', () => reply(500, { code: 'ACCOUNT_DELETE_INCOMPLETE' }), copy.deleteIncomplete],
  ])('explains it when %s and lets the user retry', async (_name, response, message) => {
    fetchMock.mockResolvedValue(response());
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(confirmButton()).toBeEnabled();
    expect(h.assign).not.toHaveBeenCalled();
    expect(h.expired).toHaveBeenCalledTimes(response().status < 500 ? 1 : 0);
  });

  it('says how long a publishing post can block, and that an ended live stays ended', () => {
    expect(copy.deletePublishing).toContain('até 30 minutos');
    expect(accountI18nEn.deletePublishing).toContain('up to 30 minutes');
    expect(copy.deleteNetworks).toContain('live já encerrada continua encerrada');
    expect(accountI18nEn.deleteNetworks).toContain('live that already ended stays ended');
  });

  it('treats a lost connection as an unfinished deletion', async () => {
    fetchMock.mockRejectedValue(new TypeError('network'));
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.deleteIncomplete);
  });
});
