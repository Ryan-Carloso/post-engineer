import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/client-logger', () => ({ logClientError: vi.fn() }));

import { logClientError } from '@/lib/client-logger';
import { I18nProvider } from '@/lib/i18n/provider';
import { STORAGE_KEY } from '@/lib/i18n/types';
import SegmentError from '../(main)/error';

function renderBoundary(reset: () => void) {
  const error = Object.assign(new Error('boom'), { digest: 'DIGEST123' });
  return render(
    <I18nProvider>
      <SegmentError error={error} reset={reset} />
    </I18nProvider>,
  );
}

describe('app/(main)/error boundary', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('renders English copy with retry, home link and digest when locale is en', () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    const reset = vi.fn();
    renderBoundary(reset);

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('Try again')).toBeInTheDocument();
    expect(screen.getByText('DIGEST123')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');

    fireEvent.click(screen.getByText('Try again'));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('renders Portuguese copy when locale is pt', () => {
    window.localStorage.setItem(STORAGE_KEY, 'pt');
    renderBoundary(vi.fn());

    expect(screen.getByText('Algo deu errado')).toBeInTheDocument();
    expect(screen.getByText('Tentar novamente')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar para o início' })).toHaveAttribute('href', '/');
  });

  it('logs the render error with its digest', () => {
    renderBoundary(vi.fn());
    expect(vi.mocked(logClientError)).toHaveBeenCalledWith(
      'React render error (segment boundary)',
      expect.objectContaining({ message: 'boom' }),
      { digest: 'DIGEST123' },
    );
  });

  it('hides the digest line when the error carries no digest', () => {
    window.localStorage.setItem(STORAGE_KEY, 'en');
    render(
      <I18nProvider>
        <SegmentError error={new Error('boom')} reset={vi.fn()} />
      </I18nProvider>,
    );

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText(/error reference/i)).not.toBeInTheDocument();
  });
});
