import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ACCOUNT_PROVIDERS } from '@/lib/providers/registry';
import { dictionaries } from '@/lib/i18n';
import { PROVIDER_BRANDS, ProviderBrandIcon } from '@/components/provider-brand-icon';

function lookup(dictionary: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (
    typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined
  ), dictionary);
}

describe('ProviderBrandIcon', () => {


  it('names every provider with a label that exists in both locales', () => {
    for (const provider of ACCOUNT_PROVIDERS) {
      const key = PROVIDER_BRANDS[provider].labelKey;
      expect(typeof lookup(dictionaries.en, key), `${provider} en`).toBe('string');
      expect(typeof lookup(dictionaries.pt, key), `${provider} pt`).toBe('string');
    }
  });

  it('renders the kick and fanvue brand tiles with their labels', () => {
    expect(PROVIDER_BRANDS.kick).toMatchObject({ tileClassName: 'bg-muted', labelKey: 'accounts.kickLabel' });
    expect(PROVIDER_BRANDS.fanvue).toMatchObject({ tileClassName: 'bg-muted', labelKey: 'accounts.fanvueLabel' });
    render(<ProviderBrandIcon provider="kick" />);
    expect(screen.getByTestId('provider-brand-kick')).toHaveClass('bg-muted');
    expect(screen.getByRole('img', { name: 'kick' })).toBeInTheDocument();
    render(<ProviderBrandIcon provider="fanvue" />);
    expect(screen.getByTestId('provider-brand-fanvue')).toHaveClass('bg-muted');
    expect(screen.getByRole('img', { name: 'fanvue' })).toBeInTheDocument();
  });
});
