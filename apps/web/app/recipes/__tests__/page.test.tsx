import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => {
  const translations: Record<string, string> = {
    'recipes.title': 'API and MCP setup',
    'recipes.subtitle':
      'Create your API key, connect your agent over MCP, and start publishing with your account.',
    'recipes.stepKeyTitle': 'Create your API key',
    'recipes.stepKeyHint': 'It connects your agent to your account.',
    'recipes.stepSetupTitle': 'Send the setup prompt to your agent',
    'recipes.stepSetupHint': 'Paste it into your agent.',
    'recipes.signInCta': 'Sign in or create an account',
    'recipes.signInHint': 'Sign in to create your API key.',
    'apiKeys.copyPrompt': 'Copy prompt',
    'apiKeys.docsCopied': 'Copied!',
  };
  return {
    useI18n: () => ({
      t: (key: string, vars?: Record<string, string | number>) =>
        vars === undefined ? (translations[key] ?? key) : `${key}:${JSON.stringify(vars)}`,
      locale: 'en' as const,
      setLocale: vi.fn(),
    }),
  };
});

vi.mock('@/components/ui/api-keys-section', () => ({
  default: ({ onKeyCreated }: { onKeyCreated?: () => void }) => (
    <button type="button" data-testid="api-keys-section" onClick={() => onKeyCreated?.()}>
      create key
    </button>
  ),
}));

vi.mock('../components/connected-apps-section', () => ({ default: () => <section data-testid="connected-apps" /> }));
vi.mock('../components/my-prompts-section', () => ({ default: () => <section data-testid="my-prompts-section" /> }));

import RecipesPage from '../page';
import { SignedInProvider } from '@/components/session-gate';
import { buildInstallPrompt } from '@/lib/mcp-install-prompt';

function renderPage(signedIn: boolean) {
  return render(
    <SignedInProvider signedIn={signedIn}>
      <RecipesPage />
    </SignedInProvider>,
  );
}

describe('/recipes setup page', () => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      writable: true,
      configurable: true,
    });
  });

  it('shows the two setup steps and then the prompts of the person', () => {
    renderPage(true);
    expect(screen.getByRole('heading', { name: 'API and MCP setup' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Create your API key' })).toBeInTheDocument();
    expect(screen.getByTestId('api-keys-section')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Send the setup prompt to your agent' })).toBeInTheDocument();
    expect(screen.queryByTestId('recipes-hub')).not.toBeInTheDocument();
    expect(screen.getByTestId('connected-apps')).toBeInTheDocument();
    expect(screen.getByTestId('my-prompts-section')).toBeInTheDocument();
    expect(screen.queryByText('Role setup recipes')).not.toBeInTheDocument();
  });

  it('keeps the install prompt as a placeholder, never carrying a real key', () => {
    renderPage(true);
    const prompt = screen.getByTestId('mcp-install-prompt');
    expect(prompt.textContent).toBe(buildInstallPrompt('en'));
    expect(prompt.textContent).toContain('<MY_API_KEY>');
    expect(prompt.textContent).not.toContain('pe_live_');
  });

  it('shows a sign-in call to action to a visitor who is not signed in', () => {
    renderPage(false);
    expect(screen.queryByTestId('api-keys-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('my-prompts-section')).not.toBeInTheDocument();
    const cta = screen.getByRole('link', { name: 'Sign in or create an account' });
    expect(cta).toHaveAttribute('href', '/login?next=/recipes');
    expect(screen.getByText('Sign in to create your API key.')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-install-prompt')).toBeInTheDocument();
  });

  it('highlights the setup step after a key is created', () => {
    renderPage(true);
    expect(screen.getByTestId('hub-step-2')).toHaveAttribute('data-highlighted', 'false');
    fireEvent.click(screen.getByTestId('api-keys-section'));
    expect(screen.getByTestId('hub-step-2')).toHaveAttribute('data-highlighted', 'true');
  });
});
