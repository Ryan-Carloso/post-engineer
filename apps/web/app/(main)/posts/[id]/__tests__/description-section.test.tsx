import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      key === 'posts.descriptionCount' ? `${vars?.count} chars` : key,
    locale: 'en',
  }),
}));

const updateState = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, isError: false }));
vi.mock('@/lib/api', () => ({
  useUpdateSlotMutation: () => updateState,
}));

import { DescriptionSection } from '../description-section';

describe('DescriptionSection', () => {
  beforeEach(() => {
    updateState.mutate.mockReset();
    updateState.isPending = false;
    updateState.isError = false;
  });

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

  it('opens the editor with the current description and saves the edit', () => {
    render(<DescriptionSection description="Current copy" slotId="slot-1" canEdit />);

    fireEvent.click(screen.getByRole('button', { name: 'posts.editDescription' }));
    const textarea = screen.getByRole('textbox');
    expect(textarea).toHaveValue('Current copy');

    fireEvent.change(textarea, { target: { value: 'Updated copy' } });
    fireEvent.click(screen.getByRole('button', { name: 'posts.save' }));

    expect(updateState.mutate).toHaveBeenCalledWith(
      { slotId: 'slot-1', description: 'Updated copy' },
      expect.anything(),
    );
  });

  it('opens an empty editor when the post has no description and restores it on cancel', () => {
    render(<DescriptionSection description={null} slotId="slot-1" canEdit />);

    fireEvent.click(screen.getByRole('button', { name: 'posts.editDescription' }));
    const textarea = screen.getByRole('textbox');
    expect(textarea).toHaveValue('');

    fireEvent.change(textarea, { target: { value: 'Draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'posts.cancel' }));

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'posts.editDescription' }));
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('hides the editor when the post cannot be edited', () => {
    render(<DescriptionSection description="Read only" slotId="slot-1" />);
    expect(screen.queryByRole('button', { name: 'posts.editDescription' })).toBeNull();
  });
});
