import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: 'en' as const,
    setLocale: vi.fn(),
  }),
}));

vi.mock('@/app/recipes/components/my-prompts-section', () => ({
  default: () => <div data-testid="my-prompts-section" />,
}));

import PromptsPage from '../page';

describe('app/(main)/prompts — PromptsPage', () => {
  it('renders the prompts header and the user prompts manager', () => {
    render(<PromptsPage />);
    expect(screen.getByRole('heading', { name: 'userPrompts.stepTitle' })).toBeInTheDocument();
    expect(screen.getByText('userPrompts.stepHint')).toBeInTheDocument();
    expect(screen.getByTestId('my-prompts-section')).toBeInTheDocument();
  });
});
