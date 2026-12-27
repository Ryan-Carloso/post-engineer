import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  OAuthConfiguredProvider,
  useOAuthProviderConfig,
  type OAuthProviderConfigValue,
} from '@/lib/oauth-configured-context';
import type { OAuthConnectProvider } from '@/lib/contracts/providers';

function Probe({ provider }: { provider: OAuthConnectProvider }) {
  const { configured, selfHosted, missingEnvVars } = useOAuthProviderConfig(provider);
  return (
    <div>
      <span data-testid="configured">{String(configured)}</span>
      <span data-testid="self-hosted">{String(selfHosted)}</span>
      <span data-testid="missing">{missingEnvVars.join(',')}</span>
    </div>
  );
}

describe('useOAuthProviderConfig', () => {
  it('degrades to not configured when the provider entry is missing from the map', () => {
    const value = {
      selfHosted: true,
      providers: {},
    } as unknown as OAuthProviderConfigValue;
    render(
      <OAuthConfiguredProvider configured={value}>
        <Probe provider="youtube" />
      </OAuthConfiguredProvider>,
    );
    expect(screen.getByTestId('configured')).toHaveTextContent('false');
    expect(screen.getByTestId('self-hosted')).toHaveTextContent('true');
    expect(screen.getByTestId('missing')).toHaveTextContent('');
  });

  it('returns the entry values when the provider is present', () => {
    const value = {
      selfHosted: false,
      providers: {
        youtube: { configured: false, missingEnvVars: ['GOOGLE_CLIENT_ID'] },
      },
    } as unknown as OAuthProviderConfigValue;
    render(
      <OAuthConfiguredProvider configured={value}>
        <Probe provider="youtube" />
      </OAuthConfiguredProvider>,
    );
    expect(screen.getByTestId('configured')).toHaveTextContent('false');
    expect(screen.getByTestId('self-hosted')).toHaveTextContent('false');
    expect(screen.getByTestId('missing')).toHaveTextContent('GOOGLE_CLIENT_ID');
  });
});
