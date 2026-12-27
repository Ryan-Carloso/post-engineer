import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en' }),
}));

import CopyPromptBlock from '../copy-prompt-block';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CopyPromptBlock', () => {
  it('shows an error when the clipboard write is rejected', async () => {
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      writable: true,
      configurable: true,
    });
    render(<CopyPromptBlock prompt="Full prompt" />);
    fireEvent.click(screen.getByRole('button', { name: 'recipes.copyFullPrompt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('recipes.copyFailed');
  });

  it('confirms a successful copy', async () => {
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      writable: true,
      configurable: true,
    });
    render(<CopyPromptBlock prompt="Full prompt" />);
    fireEvent.click(screen.getByRole('button', { name: 'recipes.copyFullPrompt' }));
    expect(await screen.findByRole('button', { name: 'recipes.copiedPrompt' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
