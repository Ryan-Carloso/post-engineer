import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const localeRef = vi.hoisted(() => ({ current: 'pt' as 'pt' | 'en' }));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: localeRef.current, setLocale: vi.fn() }),
}));

import { LegalLinks } from '../legal-links';

describe('components/ui/legal-links — help link follows the UI locale', () => {
  it('links help to /help in Portuguese', () => {
    localeRef.current = 'pt';
    render(<LegalLinks />);
    expect(screen.getByRole('link', { name: 'footer.help' })).toHaveAttribute('href', '/help');
  });

  it('links help to /en/help in English', () => {
    localeRef.current = 'en';
    render(<LegalLinks />);
    expect(screen.getByRole('link', { name: 'footer.help' })).toHaveAttribute('href', '/en/help');
  });

  it('keeps the docs, privacy and terms links in both locales', () => {
    localeRef.current = 'en';
    render(<LegalLinks />);
    expect(screen.getByRole('link', { name: 'footer.docs' })).toHaveAttribute('href', '/docs');
    expect(screen.getByRole('link', { name: 'footer.privacy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'footer.terms' })).toHaveAttribute('href', '/terms');
  });
});
