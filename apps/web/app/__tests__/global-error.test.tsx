import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/client-logger', () => ({ logClientError: vi.fn() }));

import { STORAGE_KEY } from '@/lib/i18n/types';

async function renderGlobalError(reset: () => void): Promise<void> {
  vi.resetModules();
  const { default: GlobalError } = await import('../global-error');
  const error = Object.assign(new Error('boom'), { digest: 'DIGEST123' });
  render(<GlobalError error={error} reset={reset} />);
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
});
