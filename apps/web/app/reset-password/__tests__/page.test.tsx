import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockGetSession = vi.fn();
const mockUpdateUser = vi.fn();
const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: { getSession: mockGetSession, updateUser: mockUpdateUser },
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
});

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
});
