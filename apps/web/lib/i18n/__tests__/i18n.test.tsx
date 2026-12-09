import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

import { ptDictionary, enDictionary, dictionaries, LOCALES } from '@/lib/i18n';
import { STORAGE_KEY, DEFAULT_LOCALE } from '@/lib/i18n/types';
import { I18nProvider, useI18n } from '@/lib/i18n/provider';

describe('i18n dictionaries', () => {
  it('exposes pt dictionary', () => {
    expect(ptDictionary.nav.brand).toBe('Post Engineer');
    expect(ptDictionary.posts.title).toBeTruthy();
  });

  it('exposes en dictionary', () => {
    expect(enDictionary.nav.brand).toBe('Post Engineer');
    expect(enDictionary.posts.title).toBeTruthy();
  });

  it('dictionaries maps locales to data', () => {
    expect(dictionaries.pt).toBe(ptDictionary);
    expect(dictionaries.en).toBe(enDictionary);
  });

  it('LOCALES lists pt and en, default is pt', () => {
    expect(LOCALES.map((l) => l.value)).toEqual(['pt', 'en']);
    expect(DEFAULT_LOCALE).toBe('pt');
  });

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

  it('carries no scheduling copy', () => {
    for (const key of ['schedule', 'scheduleHint'] as const) {
      expect(ptDictionary.nav).not.toHaveProperty(key);
      expect(enDictionary.nav).not.toHaveProperty(key);
    }
    expect(ptDictionary).not.toHaveProperty('fillSchedule');
    expect(enDictionary).not.toHaveProperty('fillSchedule');
  });

  it('sends metrics readers to the networks destination by its nav name in both locales', () => {
    for (const dictionary of [ptDictionary, enDictionary]) {
      const destination = dictionary.nav.accounts;
      for (const copy of [
        dictionary.metrics.reconnectBody,
        dictionary.metrics.reconnectAction,
        dictionary.metrics.coverageYoutubeHint,
      ]) {
        expect(copy).toContain(destination);
        expect(copy).not.toMatch(/\b(Accounts|Contas)\b/);
      }
    }
  });

  it('names the prompts destination the same on the page as in the nav in both locales', () => {
    for (const dictionary of [ptDictionary, enDictionary]) {
      expect(dictionary.recipes.title).toBe(dictionary.nav.prompts);
    }
  });

  it('carries the prompts tab copy in both locales', () => {
    expect(ptDictionary.nav.prompts).toBe('Prompts');
    expect(enDictionary.nav.prompts).toBe('Prompts');
    expect(ptDictionary.nav.posts).toBe('Publicações');
    expect(enDictionary.nav.posts).toBe('Posts');
    expect(ptDictionary.posts.title).toBe('Publicações');
    expect(ptDictionary.posts.subtitle).toContain('publicações');
    expect(ptDictionary.posts.subtitle).toMatch(/MCP/);
    expect(ptDictionary.recipes.subtitle).toMatch(/MCP first/);
    expect(enDictionary.recipes.subtitle).toMatch(/MCP-first/);
    expect(ptDictionary.nav.postsHint).toBe('Calendário de publicações');
    expect(enDictionary.posts.title).toBe('Posts');
    expect(ptDictionary.nav.promptsHint).toBeTruthy();
    expect(enDictionary.nav.promptsHint).toBeTruthy();
  });

  it('carries no home tab copy', () => {
    for (const key of ['home', 'homeHint'] as const) {
      expect(ptDictionary.nav).not.toHaveProperty(key);
      expect(enDictionary.nav).not.toHaveProperty(key);
    }
  });

  it('carries the onboarding wizard copy in both locales, in plain language', () => {
    expect(ptDictionary.onboarding.step2Body).toMatch(/uma rede/);
    expect(enDictionary.onboarding.step2Body).toMatch(/one network/);
    expect(ptDictionary.onboarding.step2Body).not.toMatch(/MCP/);
    expect(enDictionary.onboarding.step2Body).not.toMatch(/MCP/);
    expect(ptDictionary.onboarding.step5OpenSource).toBe('É open source. Curtiu? Dê uma estrela no GitHub.');
    expect(enDictionary.onboarding.step5OpenSource).toBe('It is open source. Like it? Star it on GitHub.');
    expect(ptDictionary.onboarding.stepOf).toBe('Passo {step} de 5');
    expect(enDictionary.onboarding.stepOf).toBe('Step {step} of 5');
    expect(ptDictionary.onboarding.skip).toBe('Faço isso depois');
    expect(enDictionary.onboarding.skip).toBe("I'll do this later");
    expect(ptDictionary.onboarding.step1Body).toBe('Você traz o vídeo. Nós agendamos nas contas que você conectar.');
    expect(enDictionary.onboarding.step1Body).toBe('You bring the video. We schedule it to the accounts you connect.');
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
          {t('accounts.accountsConnected', { count: 3 })}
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
      ptDictionary.accounts.accountsConnected.replace('{count}', '3'),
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

  it('server render uses the default locale even when a locale is stored', () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    const Subtitle = () => <span>{useI18n().t('nav.brandSubtitle')}</span>;
    const html = renderToString(
      <I18nProvider>
        <Subtitle />
      </I18nProvider>,
    );
    expect(html).toContain(ptDictionary.nav.brandSubtitle);
    expect(html).not.toContain(enDictionary.nav.brandSubtitle);
    window.localStorage.removeItem(STORAGE_KEY);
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
      enDictionary.accounts.accountsConnected.replace('{count}', '3'),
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

  it('t translates oauth error keys', () => {
    const Oauth = () => (
      <span data-testid="oauth">{useI18n().t('oauth.popupBlocked')}</span>
    );
    render(
      <I18nProvider>
        <Oauth />
      </I18nProvider>,
    );
    expect(screen.getByTestId('oauth').textContent).toBe(
      ptDictionary.oauth.popupBlocked,
    );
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
