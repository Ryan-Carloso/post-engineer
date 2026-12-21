import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ERROR_CODES } from '@/lib/error-codes';
import { I18nProvider } from '@/lib/i18n/provider';
import { GhostSetupGuide, ghostConnectErrorKey } from '@/components/ghost-setup-guide';

describe('ghostConnectErrorKey', () => {
  it.each([
    [ERROR_CODES.GHOST_INVALID_ADMIN_URL, 'accounts.ghostErrorInvalidUrl'],
    [ERROR_CODES.GHOST_INVALID_API_KEY, 'accounts.ghostErrorInvalidKey'],
    [ERROR_CODES.GHOST_CREDENTIAL_REJECTED, 'accounts.ghostErrorCredentialRejected'],
    [ERROR_CODES.GHOST_ACCESS_FORBIDDEN, 'accounts.ghostErrorForbidden'],
    [ERROR_CODES.GHOST_SITE_NOT_FOUND, 'accounts.ghostErrorSiteNotFound'],
    [ERROR_CODES.GHOST_INVALID_RESPONSE, 'accounts.ghostErrorInvalidResponse'],
    [ERROR_CODES.GHOST_URL_NOT_ALLOWED, 'accounts.ghostErrorUrlNotAllowed'],
    [ERROR_CODES.GHOST_UNAVAILABLE, 'accounts.ghostErrorUnavailable'],
  ])('maps %s to its own localized message key', (code, key) => {
    expect(ghostConnectErrorKey(code)).toBe(key);
  });

  it.each([undefined, null, '', 'GHOST_UNKNOWN', 42, {}])(
    'falls back to the generic connect error for %s',
    (code) => {
      expect(ghostConnectErrorKey(code)).toBe('accounts.ghostConnectError');
    },
  );
});

describe('GhostSetupGuide', () => {
  it('renders the setup title and the three integration steps', () => {
    render(
      <I18nProvider>
        <GhostSetupGuide />
      </I18nProvider>,
    );

    expect(screen.getByText('Como configurar')).toBeInTheDocument();
    expect(screen.getByText(/Configurações → Integrações → Adicionar integração custom/)).toBeInTheDocument();
    expect(screen.getByText(/Copie a chave da Admin API \(formato id:secret/)).toBeInTheDocument();
    expect(screen.getByText(/Use a URL de Admin do seu site/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });
});
