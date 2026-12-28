import '@testing-library/jest-dom/vitest';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { dictionaries } from '@/lib/i18n';

const localeRef = vi.hoisted(() => ({ current: 'en' as 'pt' | 'en' }));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => {
      const [section, name] = key.split('.') as [string, string];
      const value = (dictionaries[localeRef.current] as Record<string, Record<string, string>>)[section]?.[name];
      return typeof value === 'string' ? value : key;
    },
    locale: localeRef.current,
    setLocale: vi.fn(),
  }),
}));

import { LoginDocumentTitle } from '../login-chrome';

describe('app/login/document-title — browser title follows the UI locale', () => {
  it('uses the English sign-in title in English', () => {
    localeRef.current = 'en';
    render(<LoginDocumentTitle />);
    expect(document.title).toBe('Sign in or create your account — Post Engineer');
  });

  it('uses the Portuguese sign-in title in Portuguese', () => {
    localeRef.current = 'pt';
    render(<LoginDocumentTitle />);
    expect(document.title).toBe('Entre ou crie sua conta — Post Engineer');
  });
});
