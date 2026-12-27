import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      key === 'posts.descriptionCount' ? `${vars?.count} chars` : key,
    locale: 'en',
  }),
}));

import { DescriptionSection } from '../description-section';

describe('DescriptionSection', () => {
  it('preserves line breaks', () => {
    render(<DescriptionSection description={'First line\nSecond line'} />);
    const text = screen.getByText(/First line/);
    expect(text).toHaveTextContent('Second line');
    expect(text.className).toContain('whitespace-pre-wrap');
    expect(screen.queryByText(/chars/)).toBeNull();
  });

  it('shows the fallback for a missing or blank description', () => {
    const { rerender } = render(<DescriptionSection description={null} />);
    expect(screen.getByText('posts.descriptionNone')).toBeInTheDocument();
    rerender(<DescriptionSection description="   " />);
    expect(screen.getByText('posts.descriptionNone')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('never offers its own edit button; the unified editor owns editing', () => {
    render(<DescriptionSection description="Current copy" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('labels the section for assistive tech', () => {
    render(<DescriptionSection description="Copy" />);
    expect(screen.getByLabelText('posts.descriptionLabel')).toBeInTheDocument();
  });

  it('keeps long descriptions intact', () => {
    const long = 'word '.repeat(200).trim();
    render(<DescriptionSection description={long} />);
    expect(screen.getByText(long)).toBeInTheDocument();
  });

  it('shows the description read-only', () => {
    render(<DescriptionSection description="Read only" />);
    expect(screen.getByText('Read only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'posts.editDescription' })).toBeNull();
  });

  it('folds a long description and opens it on demand', () => {
    render(<DescriptionSection description={'word '.repeat(200).trim()} />);
    const toggle = screen.getByRole('button', { name: 'posts.showMore' });
    const text = screen.getByText(/^word word/);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(text.className).toContain('line-clamp-6');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'posts.showLess' })).toHaveAttribute('aria-expanded', 'true');
    expect(text.className).not.toContain('line-clamp-6');
  });
});
