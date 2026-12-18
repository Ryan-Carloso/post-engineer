import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'en' as const, setLocale: vi.fn(), t: (key: string) => key }),
}));

import { PromptSourceBadge } from '../components/prompt-source-badge';

describe('PromptSourceBadge', () => {
  it('renders the verified community badge with slug test id', () => {
    render(<PromptSourceBadge slug="luna" source="community" verified isPublic={false} withTestId />);
    const badge = screen.getByTestId('user-prompt-source-luna');
    expect(badge).toHaveTextContent('userPrompts.verifiedBadge');
    expect(badge).toHaveClass('bg-success-soft', 'text-success', 'rounded-full', 'px-2.5', 'py-0.5', 'text-xs', 'font-semibold');
  });

  it('renders the unverified community badge without test id by default', () => {
    const { container } = render(<PromptSourceBadge slug="luna" source="community" verified={false} isPublic={false} />);
    expect(screen.getByText('userPrompts.communityBadge')).toHaveClass('bg-brand-soft', 'text-brand');
    expect(container.querySelector('[data-testid]')).toBeNull();
  });

  it('renders public and private visibility badges for own prompts', () => {
    render(<PromptSourceBadge slug="mine" source="own" verified={false} isPublic withTestId />);
    expect(screen.getByTestId('user-prompt-visibility-mine')).toHaveTextContent('userPrompts.badgePublic');
    render(<PromptSourceBadge slug="mine" source="own" verified={false} isPublic={false} withTestId />);
    expect(screen.getAllByTestId('user-prompt-visibility-mine')[1]).toHaveTextContent('userPrompts.badgePrivate');
  });
});
