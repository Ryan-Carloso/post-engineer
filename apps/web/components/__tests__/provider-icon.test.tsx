import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ACCOUNT_PROVIDERS } from '@/lib/providers/registry';
import { dictionaries } from '@/lib/i18n';
import { ProviderIcon, PROVIDER_LABEL_KEYS } from '@/components/provider-icon';

function lookup(dictionary: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (
    typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined
  ), dictionary);
}

describe('ProviderIcon', () => {
  it('renders a labelled glyph for every account provider in the registry', () => {
    for (const provider of ACCOUNT_PROVIDERS) {
      const { unmount } = render(<ProviderIcon provider={provider} />);
      expect(screen.getByRole('img', { name: provider })).toBeInTheDocument();
      unmount();
    }
  });

  it('renders the WordPress glyph in its brand colour', () => {
    render(<ProviderIcon provider="wordpress" />);
    const icon = screen.getByRole('img', { name: 'wordpress' });
    expect(icon).toHaveClass('text-[#21759b]');
    expect(icon.querySelector('path')?.getAttribute('d')).toContain('M12 2a10 10 0 1 0 0 20');
  });

  it('hides the svg from assistive tech (the span carries the name)', () => {
    render(<ProviderIcon provider="youtube" />);
    const svg = screen.getByRole('img', { name: 'youtube' }).querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });

  it('names every provider with a label that exists in both locales', () => {
    for (const provider of ACCOUNT_PROVIDERS) {
      const key = PROVIDER_LABEL_KEYS[provider];
      expect(typeof lookup(dictionaries.en, key), `${provider} en`).toBe('string');
      expect(typeof lookup(dictionaries.pt, key), `${provider} pt`).toBe('string');
    }
  });
});
