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
    expect(icon).toHaveClass('text-provider-wordpress');
    expect(icon.querySelector('path')?.getAttribute('d')).toContain('M12 2a10 10 0 1 0 0 20');
  });

  it('renders the Dev.to glyph in the foreground colour', () => {
    render(<ProviderIcon provider="devto" />);
    const icon = screen.getByRole('img', { name: 'devto' });
    expect(icon).toHaveClass('text-foreground');
    expect(icon.querySelector('path')?.getAttribute('d')).toBe(
      'M7.4 8.6v6.8H4.5V8.6h2.9Zm-1.4 1.5v3.8h.4v-3.8h-.4Zm7.6-1.5c1.6 0 2.4 1 2.4 2.5v1.8c0 1.5-.8 2.5-2.4 2.5h-2.7V8.6h2.7Zm-.5 1.5h-.8v3.8h.8c.8 0 1.1-.4 1.1-1.2v-1.4c0-.8-.3-1.2-1.1-1.2Zm6.8-1.5v1.5h-2.6v1.2h2.2v1.4h-2.2v1.2h2.6v1.5h-4.1V8.6h4.1Z',
    );
    expect(PROVIDER_LABEL_KEYS.devto).toBe('accounts.devtoLabel');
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
