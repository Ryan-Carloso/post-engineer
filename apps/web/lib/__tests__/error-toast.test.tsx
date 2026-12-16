import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() }),
}));

import { ErrorToastProvider, useErrorToast } from '../error-toast';
import { HttpStatusError, ValidationError } from '../errors';

function Trigger({ error }: { error: unknown }) {
  const { notify } = useErrorToast();
  return (
    <button type="button" onClick={() => notify(error)}>
      trigger
    </button>
  );
}

function renderWithProvider(error: unknown) {
  return render(
    <ErrorToastProvider>
      <Trigger error={error} />
    </ErrorToastProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ErrorToastProvider', () => {
  it('shows the error message with its field suggestion', () => {
    renderWithProvider(new ValidationError('title is required.', 'title'));
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    expect(screen.getByText('title is required.')).toBeInTheDocument();
    expect(screen.getByText('Field "title" is invalid')).toBeInTheDocument();
  });

  it('omits the generic unknown-error suggestions for plain status errors', () => {
    renderWithProvider(new HttpStatusError('Server exploded', 500));
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    expect(screen.getByText('Server exploded')).toBeInTheDocument();
    expect(screen.queryByText('An unknown error occurred')).toBeNull();
  });

  it('scrubs secret-looking values out of the message', () => {
    renderWithProvider(new Error('request failed token=supersecretvalue123'));
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    expect(screen.queryByText(/supersecretvalue123/)).toBeNull();
    expect(screen.getByText(/request failed/)).toBeInTheDocument();
  });

  it('dismisses on click and after the timeout', () => {
    vi.useFakeTimers();
    renderWithProvider(new Error('boom'));
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    expect(screen.getByText('boom')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'posts.toastDismiss' }));
    expect(screen.queryByText('boom')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    expect(screen.getByText('boom')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    expect(screen.queryByText('boom')).toBeNull();
  });

  it('notify outside a provider is a no-op', () => {
    render(<Trigger error={new Error('boom')} />);
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    expect(screen.queryByText('boom')).toBeNull();
  });
});
