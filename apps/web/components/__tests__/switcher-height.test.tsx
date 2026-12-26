import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { LocaleSwitcher } from '@/components/ui/locale-switcher';
import { ThemeToggle } from '@/components/ui/theme-toggle';

describe('header preference switchers', () => {
  it('share the same control height and stretch their buttons to fill it', () => {
    render(
      <I18nProvider>
        <div>
          <LocaleSwitcher />
          <ThemeToggle
            value="system"
            onChange={vi.fn()}
            labels={{ group: 'Tema', light: 'Claro', dark: 'Escuro', system: 'Sistema' }}
          />
        </div>
      </I18nProvider>,
    );

    const localeGroup = screen.getByRole('button', { name: 'PT' }).parentElement;
    const themeGroup = screen.getByRole('group', { name: 'Tema' });
    expect(localeGroup).toHaveClass('h-11');
    expect(themeGroup).toHaveClass('h-11');
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveClass('h-full', 'min-h-0');
    }
  });
});
