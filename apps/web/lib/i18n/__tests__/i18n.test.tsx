import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';


import { ptDictionary, enDictionary } from '@/lib/i18n';
import { STORAGE_KEY } from '@/lib/i18n/types';
import { I18nProvider, useI18n } from '@/lib/i18n/provider';

describe('i18n dictionaries', () => {


  it('pt and en have identical key shapes', () => {
    const keys = (obj: Record<string, unknown>): string[] =>
      Object.keys(obj).sort();
    expect(keys(ptDictionary as Record<string, unknown>)).toEqual(
      keys(enDictionary as Record<string, unknown>),
    );
    for (const section of Object.keys(ptDictionary)) {
      const ptSection = ptDictionary[section as keyof typeof ptDictionary];
      const enSection = enDictionary[section as keyof typeof enDictionary];
      expect(keys(ptSection as Record<string, unknown>)).toEqual(
        keys(enSection as Record<string, unknown>),
      );
    }
  });


  it('keeps the same interpolation placeholders in every key of both locales', () => {
    const placeholdersOf = (value: unknown): string[] => {
      if (typeof value === 'string') {
        return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
      }
      if (Array.isArray(value)) {
        return value.flatMap((item) => placeholdersOf(item)).sort();
      }
      return [];
    };
    for (const section of Object.keys(ptDictionary) as Array<keyof typeof ptDictionary>) {
      const ptSection = ptDictionary[section] as Record<string, unknown>;
      const enSection = enDictionary[section] as unknown as Record<string, unknown>;
      for (const key of Object.keys(ptSection)) {
        expect(placeholdersOf(enSection[key]), `en ${String(section)}.${key}`).toEqual(placeholdersOf(ptSection[key]));
      }
    }
  });

  it('sends metrics readers to the networks destination by its nav name in both locales', () => {
    for (const dictionary of [ptDictionary, enDictionary]) {
      const destination = dictionary.nav.channels;
      for (const copy of [
        dictionary.metrics.reconnectBody,
        dictionary.metrics.reconnectAction,
      ]) {
        expect(copy).toContain(destination);
        expect(copy).not.toMatch(/\b(Accounts|Contas)\b/);
      }
    }
  });
});

describe('I18nProvider', () => {
  const TestConsumer = () => {
    const { locale, setLocale, t } = useI18n();
    return (
      <div>
        <span data-testid="locale">{locale}</span>
        <span data-testid="brand">{t('nav.brand')}</span>
        <span data-testid="connected">
          {t('accounts.accountsWithIssues', { count: 3 })}
        </span>
        <button type="button" onClick={() => setLocale('en')}>
          switch
        </button>
      </div>
    );
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders children with default locale', () => {
    render(
      <I18nProvider>
        <TestConsumer />
      </I18nProvider>,
    );
    expect(screen.getByTestId('locale').textContent).toBe('pt');
    expect(screen.getByTestId('brand').textContent).toBe('Post Engineer');
    expect(screen.getByTestId('connected').textContent).toBe(
      ptDictionary.accounts.accountsWithIssues.replace('{count}', '3'),
    );
  });

  it('loads stored locale on mount', () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    render(
      <I18nProvider>
        <TestConsumer />
      </I18nProvider>,
    );
    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(screen.getByTestId('brand').textContent).toBe('Post Engineer');
  });


  it('setLocale switches translations and persists to localStorage', () => {
    render(
      <I18nProvider>
        <TestConsumer />
      </I18nProvider>,
    );
    act(() => {
      screen.getByRole('button', { name: 'switch' }).click();
    });
    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('en');
    expect(screen.getByTestId('connected').textContent).toBe(
      enDictionary.accounts.accountsWithIssues.replace('{count}', '3'),
    );
  });

  it('defaults to pt when stored value is invalid', () => {
    window.localStorage.setItem(STORAGE_KEY, 'fr');
    render(
      <I18nProvider>
        <TestConsumer />
      </I18nProvider>,
    );
    expect(screen.getByTestId('locale').textContent).toBe('pt');
  });

});

describe('useI18n outside provider', () => {
  it('throws when used outside an I18nProvider', () => {
    const Boom = () => {
      useI18n();
      return null;
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Boom />)).toThrow(
      'useI18n deve ser usado dentro de <I18nProvider>',
    );
    error.mockRestore();
  });
});
