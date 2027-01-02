import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockGetSession = vi.fn();
const mockUpdateUser = vi.fn();
const mockReauthenticate = vi.fn();
const mockFetch = vi.fn();
const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: { getSession: mockGetSession, updateUser: mockUpdateUser, reauthenticate: mockReauthenticate },
  }),
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t, locale: 'en', setLocale: vi.fn() }) };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

import ResetPassword from '../page';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
  mockUpdateUser.mockResolvedValue({ error: null });
  mockReauthenticate.mockResolvedValue({ error: null });
  mockFetch.mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', mockFetch);
});

async function fillPasswords(): Promise<void> {
  fireEvent.change(await screen.findByLabelText('resetPassword.newPasswordLabel'), { target: { value: 'new-secret-1' } });
  fireEvent.change(screen.getByLabelText('resetPassword.confirmLabel'), { target: { value: 'new-secret-1' } });
}

const press = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('app/reset-password/page', () => {
  it('saves the new password through Supabase and goes to the dashboard', async () => {
    render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText('resetPassword.newPasswordLabel'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('resetPassword.confirmLabel'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'resetPassword.button' }));
    await waitFor(() => expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'new-secret-1' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
  });

  it('blocks mismatched passwords before calling Supabase', async () => {
    render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText('resetPassword.newPasswordLabel'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('resetPassword.confirmLabel'), {
      target: { value: 'different-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'resetPassword.button' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('resetPassword.mismatch');
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('shows the expired state instead of the form when there is no recovery session', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    render(<ResetPassword />);
    expect(await screen.findByText('resetPassword.expiredTitle')).toBeInTheDocument();
    expect(screen.queryByLabelText('resetPassword.newPasswordLabel')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'resetPassword.backToLogin' })).toHaveAttribute('href', '/login');
  });

  it('shows a retryable check-failed state, not the expired state, when the session check errors', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: new Error('network down') });
    render(<ResetPassword />);
    expect(await screen.findByText('resetPassword.checkFailedTitle')).toBeInTheDocument();
    expect(screen.queryByText('resetPassword.expiredTitle')).not.toBeInTheDocument();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
    fireEvent.click(screen.getByRole('button', { name: 'resetPassword.retryButton' }));
    expect(await screen.findByLabelText('resetPassword.newPasswordLabel')).toBeInTheDocument();
  });

  it('shows the check-failed state when the session check rejects', async () => {
    mockGetSession.mockRejectedValue(new Error('storage unavailable'));
    render(<ResetPassword />);
    expect(await screen.findByText('resetPassword.checkFailedTitle')).toBeInTheDocument();
    expect(screen.queryByText('resetPassword.expiredTitle')).not.toBeInTheDocument();
  });

  it('shows a fixed error when Supabase rejects the new password', async () => {
    mockUpdateUser.mockResolvedValue({ error: new Error('weak password for ada@example.com') });
    render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText('resetPassword.newPasswordLabel'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('resetPassword.confirmLabel'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'resetPassword.button' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('resetPassword.error');
    expect(alert.textContent).not.toContain('ada@example.com');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('says that keys and apps stay active, and leaves them alone unless asked', async () => {
    render(<ResetPassword />);
    await fillPasswords();
    expect(screen.getByText('account.revokeAccessHint')).toBeInTheDocument();
    press('resetPassword.button');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('ends the access of keys and apps after the password is saved, when asked', async () => {
    render(<ResetPassword />);
    await fillPasswords();
    fireEvent.click(screen.getByLabelText('account.revokeAccessOption'));
    press('resetPassword.button');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith('/api/account/revoke-access', { method: 'POST' });
    expect(mockUpdateUser.mock.invocationCallOrder[0]).toBeLessThan(mockFetch.mock.invocationCallOrder[0] ?? 0);
  });

  it('keeps keys and apps when the password could not be saved', async () => {
    mockUpdateUser.mockResolvedValue({ error: new Error('weak') });
    render(<ResetPassword />);
    await fillPasswords();
    fireEvent.click(screen.getByLabelText('account.revokeAccessOption'));
    press('resetPassword.button');
    expect(await screen.findByRole('alert')).toHaveTextContent('resetPassword.error');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('offers only the revoke again when it failed after the password was saved', async () => {
    mockFetch.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    render(<ResetPassword />);
    await fillPasswords();
    fireEvent.click(screen.getByLabelText('account.revokeAccessOption'));
    press('resetPassword.button');
    expect(await screen.findByRole('alert')).toHaveTextContent('resetPassword.revokeFailed');
    expect(mockPush).not.toHaveBeenCalled();
    press('resetPassword.revokeRetry');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
    expect(mockUpdateUser).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('lets the person go on when the revoke keeps failing', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    render(<ResetPassword />);
    await fillPasswords();
    fireEvent.click(screen.getByLabelText('account.revokeAccessOption'));
    press('resetPassword.button');
    await screen.findByRole('alert');
    press('resetPassword.continue');
    expect(mockPush).toHaveBeenCalledWith('/');
  });

  it('asks for the emailed code when Supabase wants proof, and sends it with the password', async () => {
    mockUpdateUser.mockResolvedValueOnce({ error: Object.assign(new Error('x'), { code: 'reauthentication_needed' }) });
    render(<ResetPassword />);
    await fillPasswords();
    press('resetPassword.button');
    fireEvent.change(await screen.findByLabelText('resetPassword.codeLabel'), { target: { value: ' 123456 ' } });
    expect(mockReauthenticate).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    press('resetPassword.button');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
    expect(mockUpdateUser).toHaveBeenLastCalledWith({ password: 'new-secret-1', nonce: '123456' });
  });

  it('keeps the code step open when the code is wrong', async () => {
    mockUpdateUser
      .mockResolvedValueOnce({ error: Object.assign(new Error('x'), { code: 'reauthentication_needed' }) })
      .mockResolvedValueOnce({ error: Object.assign(new Error('x'), { code: 'reauthentication_not_valid' }) });
    render(<ResetPassword />);
    await fillPasswords();
    press('resetPassword.button');
    fireEvent.change(await screen.findByLabelText('resetPassword.codeLabel'), { target: { value: '000000' } });
    press('resetPassword.button');
    expect(await screen.findByRole('alert')).toHaveTextContent('resetPassword.codeInvalid');
    expect(screen.getByLabelText('resetPassword.codeLabel')).toBeInTheDocument();
  });

  it('shows the save error when the code could not be sent', async () => {
    mockUpdateUser.mockResolvedValue({ error: Object.assign(new Error('x'), { code: 'reauthentication_needed' }) });
    mockReauthenticate.mockResolvedValue({ error: new Error('rate limited') });
    render(<ResetPassword />);
    await fillPasswords();
    press('resetPassword.button');
    expect(await screen.findByRole('alert')).toHaveTextContent('resetPassword.error');
    expect(screen.queryByLabelText('resetPassword.codeLabel')).not.toBeInTheDocument();
  });
});
