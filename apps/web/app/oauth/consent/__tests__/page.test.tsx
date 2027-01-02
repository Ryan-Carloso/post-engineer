import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({
  redirectUri: 'https://chatgpt.com/connector/oauth/callback',
  client: { clientName: 'ChatGPT' } as { clientName: string } | null,
  clientStillExists: vi.fn(async () => true),
}));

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
vi.mock('@/lib/oauth/keys', () => ({ getOAuthKeys: async () => ({}) }));
vi.mock('@/lib/oauth/tokens', () => ({
  verifyConsentRequest: async (_keys: unknown, token: string) => {
    if (token === 'expired-token') throw new Error('expired');
    return {
      sub: 'user-1',
      clientId: 'client-1',
      scope: 'mcp:tools offline_access',
      redirectUri: h.redirectUri,
    };
  },
}));
vi.mock('@/lib/oauth/resolve-client', () => ({
  resolveClient: async () => h.client,
  clientStillExists: h.clientStillExists,
}));

import OAuthConsentPage from '../page';
import { OAUTH_PERSONA_NOTICE } from '@/lib/oauth/oauth-persona-notice';

beforeEach(() => {
  h.redirectUri = 'https://chatgpt.com/connector/oauth/callback';
  h.client = { clientName: 'ChatGPT' };
});

describe('/oauth/consent', () => {
  it('shows, before approval, the host that receives access and that the app is unverified', async () => {
    h.redirectUri = 'https://app.example.net:8443/callback?from=chatgpt.com';
    render(await OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }));
    const destination = screen.getByTestId('oauth-destination');
    expect(screen.getByText('app.example.net:8443')).toBeVisible();
    expect(destination).not.toHaveTextContent('chatgpt.com');
    expect(destination).toHaveTextContent('Aplicativo não verificado');
    const approve = screen.getByRole('button', { name: 'Autorizar acesso' });
    expect(destination.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names a local program when access stays on this computer', async () => {
    h.redirectUri = 'http://localhost:9876/callback';
    render(await OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }));
    expect(screen.getByTestId('oauth-destination')).toHaveTextContent('um programa neste computador');
    expect(screen.getByText('localhost:9876')).toBeVisible();
  });

  it.each([undefined, 'expired-token'])('does not offer approval for the request %s', async (request) => {
    await expect(OAuthConsentPage({ searchParams: Promise.resolve({ request }) })).rejects.toThrow('redirect:/landing');
  });

  it('does not offer approval when the destination is not allowed', async () => {
    h.redirectUri = 'http://app.example.net/callback';
    await expect(
      OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }),
    ).rejects.toThrow('redirect:/landing');
  });

  it('does not offer approval for a client that no longer exists', async () => {
    h.client = null;
    h.clientStillExists.mockResolvedValueOnce(false);
    await expect(
      OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }),
    ).rejects.toThrow('redirect:/landing');
  });

  it('still offers approval, with the fallback name, when only the details of the client cannot be loaded', async () => {
    h.client = null;
    render(await OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }));
    expect(screen.getByRole('button', { name: 'Autorizar acesso' })).toBeInTheDocument();
    expect(h.clientStillExists).toHaveBeenCalledWith('client-1', expect.anything());
  });

  it('tells the user, before approval, that the grant reaches every persona', async () => {
    render(await OAuthConsentPage({ searchParams: Promise.resolve({ request: 'consent-token' }) }));
    const notice = screen.getByTestId('oauth-persona-notice');
    expect(notice).toHaveTextContent(OAUTH_PERSONA_NOTICE);
    expect(OAUTH_PERSONA_NOTICE).toContain('todas as suas personas');
    expect(OAUTH_PERSONA_NOTICE).toContain('inclusive as que você criar depois');
    const approve = screen.getByRole('button', { name: 'Autorizar acesso' });
    expect(notice.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
