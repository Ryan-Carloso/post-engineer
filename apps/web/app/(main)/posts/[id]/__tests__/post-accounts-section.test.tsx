import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { groupAccountsByProvider, PostAccountsSection } from '../post-accounts-section';
import type { AccountCardData } from '../account-cards';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string, vars?: Record<string, string>) => vars?.provider ? `${key}|${vars.provider}` : key, locale: 'pt', setLocale: vi.fn() }),
}));

const LUNA_ACCOUNTS: AccountCardData[] = [
  { id: 'th-1', type: 'threads', name: '@luna.summer9' },
  { id: 'did:plc:luna', type: 'bluesky', name: 'lunasummer.bsky.social', handle: '@lunasummer.bsky.social' },
  { id: 'ig-1', type: 'instagram', name: '@luna.summer9' },
  { id: 'ch-1', type: 'youtube', name: 'Luna Summer', email: 'luna@example.com' },
];

describe('groupAccountsByProvider', () => {
  it('groups accounts per network in the shared provider order and drops empty networks', () => {
    const groups = groupAccountsByProvider(LUNA_ACCOUNTS);
    expect(groups.map((group) => group.provider)).toEqual(['youtube', 'instagram', 'bluesky', 'threads']);
    expect(groups.map((group) => group.accounts.map((account) => account.id))).toEqual([['ch-1'], ['ig-1'], ['did:plc:luna'], ['th-1']]);
  });

  it('keeps every account of a network in one group', () => {
    const groups = groupAccountsByProvider([
      { id: 'ig-1', type: 'instagram', name: '@a' },
      { id: 'ch-1', type: 'youtube', name: 'A' },
      { id: 'ig-2', type: 'instagram', name: '@b' },
    ]);
    expect(groups).toEqual([
      { provider: 'youtube', accounts: [{ id: 'ch-1', type: 'youtube', name: 'A' }] },
      { provider: 'instagram', accounts: [{ id: 'ig-1', type: 'instagram', name: '@a' }, { id: 'ig-2', type: 'instagram', name: '@b' }] },
    ]);
  });
});

describe('PostAccountsSection', () => {
  it('renders nothing when the post targets no account', () => {
    const { container } = render(<PostAccountsSection accounts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('puts same-named accounts under the heading and brand tile of their own network', () => {
    render(<PostAccountsSection accounts={LUNA_ACCOUNTS} />);

    const instagram = screen.getByRole('group', { name: 'accounts.instagramLabel' });
    expect(within(instagram).getByRole('heading', { name: 'accounts.instagramLabel' })).toBeInTheDocument();
    expect(within(instagram).getByRole('img', { name: 'instagram' })).toBeInTheDocument();
    expect(within(instagram).getByText('@luna.summer9')).toBeInTheDocument();

    const threads = screen.getByRole('group', { name: 'accounts.threadsLabel' });
    expect(within(threads).getByRole('img', { name: 'threads' })).toBeInTheDocument();
    expect(within(threads).getByText('@luna.summer9')).toBeInTheDocument();
    expect(within(threads).queryByRole('img', { name: 'instagram' })).toBeNull();
  });

});

describe('PostAccountsSection publish links', () => {
  it('shows provider and full channel name with the link to the published post on the same row', () => {
    render(
      <PostAccountsSection
        accounts={[{ id: 'ch-1', type: 'youtube', name: 'Projeto Europa' }]}
        publishLinks={[{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc', accountId: 'ch-1' }]}
      />,
    );
    expect(screen.getByRole('link', { name: 'posts.openOnProvider|YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=abc');
    const name = screen.getByText('Projeto Europa');
    expect(name.className).not.toContain('truncate');
    expect(name.className).toContain('wrap-break-word');
    expect(screen.getAllByRole('group', { name: 'accounts.youtubeLabel' })).toHaveLength(1);
  });

  it('keeps a provider group for an unmatched publish link', () => {
    render(
      <PostAccountsSection
        accounts={[]}
        publishLinks={[{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc', accountId: 'gone' }]}
      />,
    );
    expect(screen.getByRole('group', { name: 'accounts.youtubeLabel' })).toBeInTheDocument();
  });

  it('matches each link to its own account and keeps every link when an account is gone', () => {
    render(
      <PostAccountsSection
        accounts={[{ id: 'ig-1', type: 'instagram', name: '@a' }, { id: 'ig-2', type: 'instagram', name: '@b' }]}
        publishLinks={[
          { provider: 'instagram', url: 'https://www.instagram.com/p/b/', accountId: 'ig-2' },
          { provider: 'instagram', url: 'https://www.instagram.com/p/a/', accountId: 'ig-1' },
          { provider: 'instagram', url: 'https://www.instagram.com/p/gone/', accountId: 'ig-3' },
        ]}
      />,
    );
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      'https://www.instagram.com/p/a/',
      'https://www.instagram.com/p/b/',
      'https://www.instagram.com/p/gone/',
    ]);
  });
});
