import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/components/not-found-view', () => ({
  NotFoundView: ({ signedIn }: { signedIn: boolean }) => (
    <div data-testid="not-found-view" data-signed-in={String(signedIn)} />
  ),
}));

import NotFound, { metadata } from '../not-found';

describe('app/not-found', () => {
  it('renders the signed-out 404 view', () => {
    render(<NotFound />);

    expect(screen.getByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'false');
  });

  it('keeps the 404 page out of search indexes', () => {
    expect(metadata.robots).toEqual({ index: false });
  });
});
