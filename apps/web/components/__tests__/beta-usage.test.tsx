import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { dictionaries } from '@/lib/i18n';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) => {
      const value = key
        .split('.')
        .reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined), dictionaries.en);
      if (typeof value !== 'string') return key;
      return Object.entries(vars ?? {}).reduce((text, [name, v]) => text.split(`{${name}}`).join(String(v)), value);
    },
    locale: 'en',
  }),
}));

import { BetaUsage } from '../beta-usage';
import type { AccessSnapshot } from '@/lib/access-query';

function warmClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const snapshot: AccessSnapshot = {
    endsAt: '2027-01-01T00:00:00.000Z',
    active: true,
    publishedThisMonth: 37,
    monthlyLimit: null,
  };
  client.setQueryData(['access-status'], snapshot);
  return client;
}

describe('BetaUsage', () => {
  it('server render omits the card even when the access query is already cached', () => {
    const html = renderToString(
      <QueryClientProvider client={warmClient()}>
        <BetaUsage />
      </QueryClientProvider>,
    );
    expect(html).not.toContain('beta-usage-card');
  });

  it('shows the card with the cached usage once mounted', () => {
    render(
      <QueryClientProvider client={warmClient()}>
        <BetaUsage />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('beta-usage-count')).toHaveTextContent('37/x');
    expect(screen.getByTestId('community-whatsapp-group')).toHaveAttribute('href', 'https://chat.whatsapp.com/IyQlA8LhnQbH3Sno4NI5uG');
    expect(screen.getByTestId('community-whatsapp')).toHaveAttribute('href', `https://wa.me/351962248268?text=${encodeURIComponent('Hi, I need help with Post Engineer.')}`);
    expect(screen.getByTestId('community-github-star')).toBeInTheDocument();
  });

  it('shows the waiting notice when the access window is not active', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['access-status'], {
      endsAt: '2020-01-01T00:00:00.000Z',
      active: false,
      publishedThisMonth: 0,
      monthlyLimit: null,
    } satisfies AccessSnapshot);
    render(
      <QueryClientProvider client={client}>
        <BetaUsage />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent(dictionaries.en.access.betaFullBadge);
    expect(screen.queryByTestId('beta-usage-count')).not.toBeInTheDocument();
  });

});
