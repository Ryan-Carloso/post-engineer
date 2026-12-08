import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      key === 'posts.descriptionCount' ? `${vars?.count} chars` : key,
    locale: 'en',
  }),
}));

vi.mock('@/lib/api', () => ({
  useUpdateSlotMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));

import { DescriptionSection } from '../description-section';

describe('DescriptionSection', () => {
  it('preserves line breaks and shows the character count', () => {
    render(<DescriptionSection description={'First line\nSecond line'} />);
    const text = screen.getByText(/First line/);
    expect(text).toHaveTextContent('Second line');
    expect(text.className).toContain('whitespace-pre-wrap');
    expect(screen.getByText('22 chars')).toBeInTheDocument();
  });

  it('shows the fallback for a missing or blank description', () => {
    const { rerender } = render(<DescriptionSection description={null} />);
    expect(screen.getByText('posts.descriptionNone')).toBeInTheDocument();
    rerender(<DescriptionSection description="   " />);
    expect(screen.getByText('posts.descriptionNone')).toBeInTheDocument();
    expect(screen.queryByText(/chars/)).not.toBeInTheDocument();
  });
});
