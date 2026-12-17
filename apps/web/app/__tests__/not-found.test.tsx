import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const getClaims = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({ auth: { getClaims } }),
}));

vi.mock('@/components/ui/app-shell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div data-testid="app-shell">{children}</div>,
}));

vi.mock('@/components/not-found-view', () => ({
  NotFoundView: ({ signedIn }: { signedIn: boolean }) => (
    <div data-testid="not-found-view" data-signed-in={String(signedIn)} />
  ),
}));

vi.mock('@/lib/self-hosted', () => ({ isSelfHosted: () => false }));

import NotFound, { metadata } from '../not-found';

describe('app/not-found', () => {
  beforeEach(() => {
    getClaims.mockReset();
  });

  it('renders the signed-out 404 view without a shell when there is no session', async () => {
    getClaims.mockResolvedValue({
      data: { claims: {} },
      error: { name: 'AuthSessionMissingError', message: 'missing' },
    });
    render(<NotFound />);

    expect(await screen.findByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'false');
    expect(screen.queryByTestId('app-shell')).toBeNull();
  });

  it('renders the signed-in 404 view inside the app shell when a subject claim exists', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
    render(<NotFound />);

    await waitFor(() => {
      expect(screen.getByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'true');
    });
    expect(screen.getByTestId('app-shell')).toContainElement(screen.getByTestId('not-found-view'));
  });

  it('keeps the 404 page out of search indexes', () => {
    expect(metadata.robots).toEqual({ index: false });
  });
});
