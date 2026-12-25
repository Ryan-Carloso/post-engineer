import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/app/recipes/components/my-prompts-section', () => ({
  default: () => <div data-testid="my-prompts-section" />,
}));

import PromptsPage from '../page';

describe('app/(main)/prompts — PromptsPage', () => {
  it('renders the user prompts manager', () => {
    render(<PromptsPage />);
    expect(screen.getByTestId('my-prompts-section')).toBeInTheDocument();
  });
});
