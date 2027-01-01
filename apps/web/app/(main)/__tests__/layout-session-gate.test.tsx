import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  serverSignedIn: vi.fn(),
  redirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  oauthProviderConfig: vi.fn(),
  isWhopConfigured: vi.fn((): boolean => false),
}));

vi.mock('@/lib/server-signed-in', () => ({
  serverSignedIn: mocks.serverSignedIn,
}));

vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
}));

vi.mock('@/lib/oauth-provider-configured', () => ({
  oauthProviderConfig: mocks.oauthProviderConfig,
}));

vi.mock('@/lib/whop/whop-client', () => ({
  isWhopConfigured: mocks.isWhopConfigured,
}));

vi.mock('@/components/ui/app-shell', () => ({
  AppShell: ({ children }: { children: ReactNode }) => <div data-testid="app-shell">{children}</div>,
}));

vi.mock('@/components/github-star-prompt', () => ({
  default: () => <div data-testid="github-star-prompt" />,
}));

import MainLayout from '../layout';

describe('app/(main)/layout session gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.serverSignedIn.mockResolvedValue(false);
    mocks.oauthProviderConfig.mockReturnValue({ selfHosted: false, providers: {} });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('redirects to /landing and builds no provider settings when there is no session', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    await expect(MainLayout({ children: 'child' })).rejects.toThrow('NEXT_REDIRECT:/landing');
    expect(mocks.serverSignedIn).toHaveBeenCalledWith('[main-layout]');
    expect(mocks.redirect).toHaveBeenCalledWith('/landing');
    expect(mocks.oauthProviderConfig).not.toHaveBeenCalled();
    expect(mocks.isWhopConfigured).not.toHaveBeenCalled();
  });

  it('renders the shell with provider settings when a session exists', async () => {
    mocks.serverSignedIn.mockResolvedValue(true);
    render(await MainLayout({ children: <p>signed-in child</p> }));
    expect(screen.getByTestId('app-shell')).toBeInTheDocument();
    expect(screen.getByText('signed-in child')).toBeInTheDocument();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.oauthProviderConfig).toHaveBeenCalledTimes(1);
  });
});
