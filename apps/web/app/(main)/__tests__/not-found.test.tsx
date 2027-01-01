import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const { cookies } = vi.hoisted(() => ({ cookies: vi.fn() }));

vi.mock('next/headers', () => ({ cookies }));
vi.mock('@/components/not-found-view', () => ({
  NotFoundView: ({ signedIn }: { signedIn: boolean }) => (
    <div data-testid="not-found-view" data-signed-in={String(signedIn)} />
  ),
}));

import MainNotFound from '../not-found';

describe('app/(main)/not-found', () => {
  it('renders the signed-in view, because the (main) layout redirects signed-out visitors before this view', () => {
    render(<MainNotFound />);
    expect(screen.getByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'true');
  });

  it('reads no request cookie, because Next renders it with every page of the group', () => {
    render(<MainNotFound />);
    expect(cookies).not.toHaveBeenCalled();
  });
});
