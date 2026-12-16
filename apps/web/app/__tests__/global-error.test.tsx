import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

vi.mock('@/lib/client-logger', () => ({ logClientError: vi.fn() }));

import { STORAGE_KEY } from '@/lib/i18n/types';

async function renderGlobalError(reset: () => void) {
  vi.resetModules();
  const { default: GlobalError } = await import('../global-error');
  const error = Object.assign(new Error('boom'), { digest: 'DIGEST123' });
  return render(<GlobalError error={error} reset={reset} />);
}

function stubLanguage(language: string): void {
  Object.defineProperty(window.navigator, 'language', { value: language, configurable: true });
}

describe('app/global-error boundary', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('renders English copy with retry, home link and digest when locale is en', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    const reset = vi.fn();
    await renderGlobalError(reset);

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('Try again')).toBeInTheDocument();
    expect(screen.getByText('DIGEST123')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');

    fireEvent.click(screen.getByText('Try again'));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('renders Portuguese copy when locale is pt', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'pt');
    await renderGlobalError(vi.fn());

    expect(screen.getByText('Algo deu errado')).toBeInTheDocument();
    expect(screen.getByText('Tentar novamente')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar para o início' })).toHaveAttribute('href', '/');
  });

  it('renders the default locale lang on the server snapshot', async () => {
    vi.resetModules();
    const { default: GlobalError } = await import('../global-error');
    const markup = renderToString(<GlobalError error={new Error('boom')} reset={vi.fn()} />);
    expect(markup).toContain('lang="pt-BR"');
  });

  it('falls back to the browser language when the stored locale is invalid', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'xx');
    stubLanguage('en-US');
    await renderGlobalError(vi.fn());
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it('defaults to Portuguese when neither storage nor browser language match', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'xx');
    stubLanguage('pt-BR');
    await renderGlobalError(vi.fn());
    expect(screen.getByText('Algo deu errado')).toBeInTheDocument();
  });

  it('hides the digest line when the error carries no digest', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    vi.resetModules();
    const { default: GlobalError } = await import('../global-error');
    render(<GlobalError error={new Error('boom')} reset={vi.fn()} />);

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText('DIGEST123')).not.toBeInTheDocument();
    expect(screen.queryByText(/error reference/i)).not.toBeInTheDocument();
  });

  it('keeps the first resolved locale for the rest of the page lifetime', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'pt');
    vi.resetModules();
    const { default: GlobalError } = await import('../global-error');
    const error = new Error('boom');
    const first = render(<GlobalError error={error} reset={vi.fn()} />);
    first.unmount();

    window.localStorage.setItem(STORAGE_KEY, 'en');
    render(<GlobalError error={error} reset={vi.fn()} />);
    expect(screen.getByText('Algo deu errado')).toBeInTheDocument();
  });

  it('unmounts without throwing', async () => {
    const mounted = await renderGlobalError(vi.fn());
    expect(() => mounted.unmount()).not.toThrow();
  });
});
