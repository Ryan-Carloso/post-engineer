import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { PersonaAvatarImageSkeleton, SocialAccountsSkeleton } from '../skeleton-blocks';

describe('PersonaAvatarImageSkeleton', () => {
  it('renders the absolute shimmer overlay', () => {
    render(<PersonaAvatarImageSkeleton />);
    expect(screen.getByTestId('persona-avatar-skeleton')).toHaveClass('skeleton-shimmer');
  });
});

describe('SocialAccountsSkeleton', () => {
  it('renders four busy account card placeholders', () => {
    const { container } = render(<SocialAccountsSkeleton />);
    const busy = container.querySelector('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(4);
  });
});
