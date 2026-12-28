import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/components/ui/card', () => ({
  Card: ({ children }: { children: ReactNode }) => <div data-testid="accounts-card">{children}</div>,
}));

vi.mock('../accounts-frame', () => ({
  AccountsFrame: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('../account-issues', () => ({
  AccountIssues: () => null,
}));

vi.mock('@/lib/providers/registry', () => ({
  isSocialProvider: (value: unknown) => value !== 'kick',
}));

vi.mock('@/components/account-tile', () => ({
  AccountTileContext: { Provider: ({ children }: { children: ReactNode }) => <>{children}</> },
}));

vi.mock('../persona-network-slot', () => ({
  NetworkSlotContext: { Provider: ({ children }: { children: ReactNode }) => <>{children}</> },
  accountKey: (provider: string, id: string) => `${provider}:${id}`,
}));

vi.mock('../provider-section-list', () => ({
  PROVIDER_SECTIONS: [
    { provider: 'youtube', Section: () => <div data-testid="section-youtube" /> },
    { provider: 'kick', Section: () => <div data-testid="section-kick" /> },
  ],
}));

vi.mock('../whop-accounts-section', () => ({
  WhopAccountsSection: () => <div data-testid="section-whop" />,
}));

import { AccountsSection } from '../accounts-section';

describe('AccountsSection — canonical provider presentation', () => {
  it('does not present Whop or Kick as publishing networks in the networks card', () => {
    render(<AccountsSection accounts={[{ provider: 'youtube', id: 'a1', label: 'Channel' }]} connected={[]} />);
    const youtube = screen.getByTestId('section-youtube');
    const kick = screen.getByTestId('section-kick');
    const whop = screen.getByTestId('section-whop');
    const networksCard = youtube.closest('[data-testid="accounts-card"]');
    expect(networksCard).not.toBeNull();
    expect(kick.closest('[data-testid="accounts-card"]')).not.toBe(networksCard);
    expect(whop.closest('[data-testid="accounts-card"]')).not.toBe(networksCard);
    expect(whop.closest('[data-testid="accounts-card"]')).not.toBe(kick.closest('[data-testid="accounts-card"]'));
  });
});
