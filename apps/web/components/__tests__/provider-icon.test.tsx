import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ACCOUNT_PROVIDERS } from '@/lib/providers/registry';
import { ProviderIcon } from '@/components/provider-icon';

describe('ProviderIcon', () => {
  it('renders a labelled glyph for every account provider in the registry', () => {
    for (const provider of ACCOUNT_PROVIDERS) {
      const { unmount } = render(<ProviderIcon provider={provider} />);
      expect(screen.getByRole('img', { name: provider })).toBeInTheDocument();
      unmount();
    }
  });

  it('hides the svg from assistive tech (the span carries the name)', () => {
    render(<ProviderIcon provider="youtube" />);
    const svg = screen.getByRole('img', { name: 'youtube' }).querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });


});
