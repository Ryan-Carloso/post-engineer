import { afterEach, describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { I18nProvider, useI18n } from '@/lib/i18n/provider';
import { STORAGE_KEY } from '@/lib/i18n/types';

function Title(): React.ReactElement {
  const { t, locale } = useI18n();
  return <h1 data-locale={locale}>{t('home.viewCalendar')}</h1>;
}

const tree = (): React.ReactElement => (
  <I18nProvider>
    <Title />
  </I18nProvider>
);

afterEach(() => {
  window.localStorage.clear();
});

describe('I18nProvider hydration', () => {
  it('renders the default locale on the server even when English is stored', () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree());

    expect(container.querySelector('h1')?.dataset.locale).toBe('pt');
  });

  it('hydrates the server markup without a mismatch when English is stored, then switches to English', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree());
    document.body.appendChild(container);
    window.localStorage.setItem(STORAGE_KEY, 'en');
    const recoverableErrors: unknown[] = [];
    let root: { unmount: () => void } | undefined;
    try {
      root = await act(async () =>
        hydrateRoot(container, tree(), { onRecoverableError: (error) => recoverableErrors.push(error) }),
      );

      expect(recoverableErrors).toEqual([]);
      expect(container.querySelector('h1')?.dataset.locale).toBe('en');
    } finally {
      const mounted = root;
      if (mounted !== undefined) act(() => mounted.unmount());
      container.remove();
    }
  });
});
