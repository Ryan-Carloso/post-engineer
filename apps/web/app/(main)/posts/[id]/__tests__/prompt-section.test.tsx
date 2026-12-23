import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

import { PromptSection } from '../prompt-section';

describe('PromptSection', () => {
  it('renders nothing without a prompt', () => {
    const { container } = render(<PromptSection prompt={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders a legacy prompt version', () => {
    render(<PromptSection prompt={{ slug: 'calm', title: 'Calm hook', version: 2, hash: null, source: 'user' }} />);
    expect(screen.getByTestId('post-prompt')).toHaveTextContent('Calm hook · v2');
  });

  it('renders a short content hash and falls back to the title alone', () => {
    const hash = `${'abcdef12'}${'0'.repeat(56)}`;
    const { rerender } = render(<PromptSection prompt={{ slug: 'calm', title: 'Calm hook', version: null, hash, source: 'official' }} />);
    expect(screen.getByTestId('post-prompt')).toHaveTextContent('Calm hook · #abcdef12');
    rerender(<PromptSection prompt={{ slug: 'calm', title: 'Calm hook', version: null, hash: null, source: 'user' }} />);
    expect(screen.getByTestId('post-prompt')).toHaveTextContent('Calm hook');
  });
});
