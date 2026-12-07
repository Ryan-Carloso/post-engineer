import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/not-found-view', () => ({
  NotFoundView: ({ signedIn }: { signedIn: boolean }) => <p>{signedIn ? 'signed-in-404' : 'signed-out-404'}</p>,
}));

import PersonaKitNotFound from '../not-found';

describe('persona kit not-found', () => {
  it('renders the 404 view without a second app shell', () => {
    const { container } = render(<PersonaKitNotFound />);
    expect(screen.getByText('signed-in-404')).toBeTruthy();
    expect(container.querySelector('aside')).toBeNull();
  });
});
