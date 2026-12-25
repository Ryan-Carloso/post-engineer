import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1', email: 'owner@example.com' } } }) },
  }),
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock('@/lib/oauth/keys', () => ({ getOAuthKeys: vi.fn(async () => ({})) }));
vi.mock('@/lib/oauth/tokens', () => ({
  verifyConsentRequest: async () => ({ sub: 'user-1', clientId: 'client-1', scope: 'mcp:tools offline_access' }),
}));
vi.mock('@/lib/oauth/resolve-client', () => ({
  resolveClient: async () => ({ clientName: 'ChatGPT' }),
}));

import OAuthConsentPage from '../page';
import { OAUTH_PERSONA_SCOPE_NOTICE } from '@/lib/oauth/persona-scope-notice';
import { getOAuthKeys } from '@/lib/oauth/keys';
import { logger } from '@/lib/logger';

describe('/oauth/consent', () => {
  it('tells the user, before approval, that the grant reaches every persona', async () => {
    render(await OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }));
    const notice = screen.getByTestId('oauth-persona-scope-notice');
    expect(notice).toHaveTextContent(OAUTH_PERSONA_SCOPE_NOTICE);
    expect(OAUTH_PERSONA_SCOPE_NOTICE).toContain('todas as suas personas');
    expect(OAUTH_PERSONA_SCOPE_NOTICE).toContain('inclusive as que você criar depois');
    const approve = screen.getByRole('button', { name: 'Autorizar acesso' });
    expect(notice.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('logs and fails instead of redirecting when the signing keys are unavailable', async () => {
    const failure = new Error('MCP_OAUTH_PRIVATE_KEY_PEM is not defined');
    vi.mocked(getOAuthKeys).mockRejectedValueOnce(failure);
    const log = vi.spyOn(logger, 'error').mockImplementation(() => 'log-id');
    try {
      await expect(
        OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }),
      ).rejects.toThrow('OAuth signing keys unavailable');
      expect(log).toHaveBeenCalledWith('[oauth/consent] OAuth signing keys unavailable', failure);
    } finally {
      log.mockRestore();
    }
  });
});
