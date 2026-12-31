import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { I18nProvider } from '@/lib/i18n/provider';
import { dictionaries } from '@/lib/i18n';
import { usePersonaStore } from '@/lib/store';
import { PersonaErrorDialog } from '../persona-error-dialog';

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem('social-hub-locale', 'en');
  usePersonaStore.getState().resetForm();
});

afterEach(() => {
  cleanup();
});

describe('PersonaErrorDialog', () => {
  it('falls back to the generic server error for prototype-key codes', () => {
    usePersonaStore.getState().setResult({ success: false, error: 'x', code: 'toString' });
    render(
      <I18nProvider>
        <PersonaErrorDialog />
      </I18nProvider>,
    );
    expect(screen.getByText(dictionaries.en.persona.errServer)).toBeInTheDocument();
    expect(document.querySelector('.bg-destructive-solid')).not.toBeNull();
  });

  it('maps known server error codes to localized copy', () => {
    usePersonaStore.getState().setResult({ success: false, error: 'x', code: 'PERSONA_NOT_FOUND' });
    render(
      <I18nProvider>
        <PersonaErrorDialog />
      </I18nProvider>,
    );
    expect(screen.getByText(dictionaries.en.persona.errCodeNotFound)).toBeInTheDocument();
  });
});
