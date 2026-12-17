import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NotFoundView } from '@/components/not-found-view';
import { PROVIDER_BRANDS } from '@/components/provider-brand-icon';
import { BETA_SEATS } from '@/lib/beta-limits';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import { dictionaries } from '@/lib/i18n';
import { notFoundStrings as notFoundStringsEn } from '@/lib/i18n/locales/en/not-found';
import { notFoundStrings as notFoundStringsPt } from '@/lib/i18n/locales/pt/not-found';
import { I18nProvider } from '@/lib/i18n/provider';
import { STORAGE_KEY } from '@/lib/i18n/types';

function renderView(signedIn: boolean): void {
  render(
    <I18nProvider>
      <NotFoundView signedIn={signedIn} />
    </I18nProvider>,
  );
}

function linkHrefs(): string[] {
  return screen.getAllByRole('link').map((link) => link.getAttribute('href') ?? '');
}

function stubClipboard(writeText: ReturnType<typeof vi.fn> | undefined): void {
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    writable: true,
    value: writeText === undefined ? undefined : { writeText },
  });
}

const pt = notFoundStringsPt.notFound;
const en = notFoundStringsEn.notFound;

function networksLine(locale: 'en' | 'pt'): string {
  return `${PUBLIC_PROVIDERS.map((provider) => dictionaries[locale].accounts[PROVIDER_BRANDS[provider].labelKey.slice('accounts.'.length) as keyof typeof dictionaries.pt.accounts]).join(', ')}.`;
}

describe('NotFoundView', () => {
  beforeEach(() => {
    window.localStorage.clear();
    stubClipboard(vi.fn().mockResolvedValue(undefined));
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('offers account creation and how it works when signed out, in that link order', () => {
    renderView(false);

    expect(screen.getByRole('heading', { level: 1, name: pt.title })).toBeInTheDocument();
    expect(screen.getByText('404')).toBeInTheDocument();
    expect(screen.getByText(pt.description)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: pt.createAccount })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: pt.howItWorks })).toHaveAttribute('href', '/landing');
    expect(linkHrefs()).toEqual(['/login', '/landing']);
    expect(screen.getByRole('list').children).toHaveLength(3);
    expect(screen.getByText(pt.stepCreateTitle)).toBeInTheDocument();
    expect(screen.getByText(pt.stepCreateBody)).toBeInTheDocument();
    expect(screen.getByText(pt.stepUploadTitle)).toBeInTheDocument();
    expect(screen.getByText(pt.stepUploadBody)).toBeInTheDocument();
    expect(screen.getByText(pt.stepScheduleTitle)).toBeInTheDocument();
    expect(screen.getByText(networksLine('pt'))).toBeInTheDocument();
    expect(screen.getByText(pt.betaNote)).toHaveTextContent(String(BETA_SEATS));
    expect(screen.getByText(pt.betaNote)).toHaveTextContent('Apache-2.0');
    expect(screen.getByTestId('not-found-agent-prompt').textContent).toBe(pt.agentPrompt);
    expect(screen.queryByRole('link', { name: pt.viewDocs })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: pt.goToDashboard })).not.toBeInTheDocument();
  });

  it('points a signed-in visitor back to the dashboard and the docs, without the sign-up pitch', () => {
    renderView(true);

    expect(screen.getByRole('heading', { level: 1, name: pt.title })).toBeInTheDocument();
    expect(screen.getByText(pt.descriptionSignedIn)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: pt.goToDashboard })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: pt.viewDocs })).toHaveAttribute('href', '/api-documentation.txt');
    expect(linkHrefs()).toEqual(['/', '/api-documentation.txt']);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByText(pt.betaNote)).not.toBeInTheDocument();
    expect(screen.queryByText(pt.createAccount)).not.toBeInTheDocument();
    expect(screen.queryByText(pt.stepCreateTitle)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: pt.agentHeading })).toBeInTheDocument();
    expect(screen.getByText(pt.agentHint)).toBeInTheDocument();
  });

  it('keeps the account pitch out of the signed-in English copy', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    renderView(true);

    expect(await screen.findByRole('heading', { level: 1, name: en.title })).toBeInTheDocument();
    expect(screen.getByText(en.descriptionSignedIn)).toBeInTheDocument();
    expect(screen.queryByText(en.createAccount)).not.toBeInTheDocument();
    expect(screen.queryByText(en.betaNote)).not.toBeInTheDocument();
    expect(screen.queryByText(/Create an account/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.goToDashboard })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: en.viewDocs })).toHaveAttribute('href', '/api-documentation.txt');
  });

  it('renders the English signed-out copy, including the agent prompt', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    renderView(false);

    expect(await screen.findByRole('heading', { level: 1, name: en.title })).toBeInTheDocument();
    expect(screen.getByText(en.description)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.createAccount })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: en.howItWorks })).toHaveAttribute('href', '/landing');
    expect(screen.getByText(en.stepCreateTitle)).toBeInTheDocument();
    expect(screen.getByText(en.stepUploadBody)).toBeInTheDocument();
    expect(screen.getByText(networksLine('en'))).toBeInTheDocument();
    expect(screen.getByText(en.betaNote)).toHaveTextContent(String(BETA_SEATS));
    expect(screen.getByTestId('not-found-agent-prompt').textContent).toBe(en.agentPrompt);
    expect(en.agentPrompt).toContain('https://post-engineer.com/llms.txt');
    expect(en.agentPrompt).toContain('npx -y post-engineer-mcp@latest');
    expect(pt.agentPrompt).toContain('https://post-engineer.com/llms.txt');
    expect(pt.agentPrompt).toContain('npx -y post-engineer-mcp@latest');
  });

  it('does not name Instagram, Threads or Facebook, or claim an AI sent the visitor', () => {
    const copy = [...Object.values(pt), ...Object.values(en)].join('\n');
    expect(copy).not.toMatch(/instagram|threads|facebook/i);
    expect(copy).not.toMatch(/sent you|brought you|enviou você|te trouxe/i);
  });

  it('copies the agent prompt and shows the copied state', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderView(false);

    fireEvent.click(screen.getByRole('button', { name: pt.copyForAgent }));

    expect(writeText).toHaveBeenCalledExactlyOnceWith(pt.agentPrompt);
    expect(await screen.findByRole('button', { name: pt.copied })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a visible error when the clipboard write is rejected', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    renderView(false);

    fireEvent.click(screen.getByRole('button', { name: pt.copyForAgent }));

    expect(await screen.findByRole('alert')).toHaveTextContent(pt.copyFailed);
    expect(screen.getByRole('button', { name: pt.copyForAgent })).toBeInTheDocument();
    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith('[copy] clipboard write failed', { message: 'denied' }),
    );
  });

  it('shows a visible error when the clipboard API is unavailable', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubClipboard(undefined);
    renderView(false);

    fireEvent.click(screen.getByRole('button', { name: pt.copyForAgent }));

    expect(screen.getByRole('alert')).toHaveTextContent(pt.copyFailed);
    expect(consoleError).toHaveBeenCalledWith('[copy] clipboard API unavailable (insecure context)');
  });
});
