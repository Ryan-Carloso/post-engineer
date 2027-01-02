import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const locale = vi.hoisted(() => ({ current: 'en' as 'en' | 'pt' }));
vi.mock('@/lib/i18n/provider', async () => {
  const { dictionaries } = await import('@/lib/i18n');
  return {
    useI18n: () => ({
      t: (_key: string, vars: Record<string, string>) =>
        dictionaries[locale.current].composer.betaCreditNote.replace('{credit}', vars.credit ?? ''),
    }),
  };
});
const credit = vi.hoisted(() => vi.fn((): string | null => 'Published with Post Engineer'));
vi.mock('@/lib/beta-limits', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/beta-limits')>()),
  betaPostCredit: credit,
}));

import { OAuthConfiguredProvider, type OAuthProviderConfigValue } from '@/lib/oauth-configured-context';
import { PostCreditNote } from '../post-credit-note';

function renderNote(selfHosted: boolean) {
  const configured: OAuthProviderConfigValue = {
    selfHosted,
    providers: {} as OAuthProviderConfigValue['providers'],
  };
  return render(
    <OAuthConfiguredProvider configured={configured}>
      <PostCreditNote />
    </OAuthConfiguredProvider>,
  );
}

describe('PostCreditNote', () => {
  afterEach(() => {
    locale.current = 'en';
    credit.mockReturnValue('Published with Post Engineer');
  });

  it.each([
    ['en', 'During the beta test only, each post ends with the line "Published with Post Engineer", when it fits the network limit.'],
    ['pt', 'Só durante o teste beta, cada post termina com a linha "Published with Post Engineer", quando ela cabe no limite da rede.'],
  ] as const)('names the line and the beta in %s', (language, text) => {
    locale.current = language;
    renderNote(false);
    expect(screen.getByTestId('post-credit-note')).toHaveTextContent(text);
  });

  it('shows nothing on a self-hosted server', () => {
    renderNote(true);
    expect(screen.queryByTestId('post-credit-note')).not.toBeInTheDocument();
  });

  it('shows nothing once the beta credit is off', () => {
    credit.mockReturnValue(null);
    renderNote(false);
    expect(screen.queryByTestId('post-credit-note')).not.toBeInTheDocument();
  });
});
