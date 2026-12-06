import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { dictionaries } from '@/lib/i18n';

const localeRef = vi.hoisted(() => ({ current: 'en' as 'en' | 'pt' }));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) => {
      const value = key
        .split('.')
        .reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined), dictionaries[localeRef.current]);
      if (typeof value !== 'string') return key;
      return Object.entries(vars ?? {}).reduce((text, [name, v]) => text.split(`{${name}}`).join(String(v)), value);
    },
    locale: localeRef.current,
  }),
}));

import { BetaUsageCard, type BetaUsageState } from '../beta-usage-card';

const DISCORD = 'https://discord.gg/test';
const GITHUB = 'https://github.com/test/test';
const WHATSAPP = 'https://wa.me/000';
const RESET = new Date('2026-12-01T00:00:00.000Z');

function renderCard(state: BetaUsageState, locale: 'en' | 'pt' = 'en') {
  localeRef.current = locale;
  return render(<BetaUsageCard state={state} whatsappUrl={WHATSAPP} discordUrl={DISCORD} githubUrl={GITHUB} />);
}

describe('BetaUsageCard', () => {
  it('shows the month count against the limit and the reset date, in English', () => {
    renderCard({ kind: 'admitted', published: 37, limit: 200, resetsAt: RESET });
    expect(screen.getByTestId('beta-usage-count')).toHaveTextContent('37/200');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Free beta');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('37 of 200 posts this monthResets on Dec 1');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '37');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '200');
    expect(screen.getByTestId('beta-usage-bar')).toHaveStyle({ width: '19%' });
  });

  it('shows the undecided limit as x in Portuguese', () => {
    renderCard({ kind: 'admitted', published: 37, limit: null, resetsAt: RESET }, 'pt');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('37 de x posts este mês');
  });

  it('shows the month count and reset date in Portuguese', () => {
    renderCard({ kind: 'admitted', published: 37, limit: 200, resetsAt: RESET }, 'pt');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Beta grátis');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('37 de 200 posts este mêsRenova em 1 de dez.');
  });

  it('turns the bar amber from 90% of the limit', () => {
    renderCard({ kind: 'admitted', published: 180, limit: 200, resetsAt: RESET });
    expect(screen.getByTestId('beta-usage-bar')).toHaveClass('bg-warning');
  });

  it('keeps the brand bar just under 90% of the limit', () => {
    renderCard({ kind: 'admitted', published: 179, limit: 200, resetsAt: RESET });
    expect(screen.getByTestId('beta-usage-bar')).toHaveClass('bg-brand');
  });

  it('says the limit is reached and caps the count at the limit', () => {
    renderCard({ kind: 'admitted', published: 203, limit: 200, resetsAt: RESET });
    expect(screen.getByTestId('beta-usage-count')).toHaveTextContent('200/200');
    expect(screen.getByTestId('beta-usage-bar')).toHaveClass('bg-destructive');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Monthly limit reached. Publishing reopens on Dec 1.');
  });

  it('says the limit is reached in Portuguese without a doubled period after the date', () => {
    renderCard({ kind: 'admitted', published: 200, limit: 200, resetsAt: RESET }, 'pt');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Limite do mês atingido. Publicar volta em 1 de dez.');
    expect(screen.getByTestId('beta-usage-card')).not.toHaveTextContent('dez..');
  });

  it('tells an account waiting for a seat that the beta is full', () => {
    renderCard({ kind: 'waiting' });
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Beta full');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('All 30 beta seats are taken.');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows the undecided beta limit as x, with no progress bar', () => {
    renderCard({ kind: 'admitted', published: 37, limit: null, resetsAt: RESET });
    expect(screen.getByTestId('beta-usage-count')).toHaveTextContent('37/x');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('37 of x posts this month');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByTestId('community-discord')).toBeInTheDocument();
    expect(screen.getByTestId('community-whatsapp')).toBeInTheDocument();
    expect(screen.getByTestId('community-github-star')).toBeInTheDocument();
  });

  it('shows only the community links to a paid account', () => {
    renderCard({ kind: 'community' });
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByTestId('beta-usage-card')).not.toHaveTextContent('Beta full');
    expect(screen.getByTestId('community-discord')).toBeInTheDocument();
    expect(screen.getByTestId('community-whatsapp')).toBeInTheDocument();
    expect(screen.getByTestId('community-github-star')).toBeInTheDocument();
  });

  it('sends questions to WhatsApp or Discord and asks for a GitHub star, each in a new tab', () => {
    renderCard({ kind: 'admitted', published: 0, limit: 200, resetsAt: RESET }, 'pt');
    expect(screen.getByTestId('community-links')).toHaveTextContent('Dúvidas? Fale com a gente');
    expect(screen.getByTestId('community-whatsapp')).toHaveAttribute('href', WHATSAPP);
    expect(screen.getByTestId('community-discord')).toHaveAttribute('href', DISCORD);
    expect(screen.getByTestId('community-github-star')).toHaveAttribute('href', GITHUB);
    expect(screen.getByTestId('community-github-star')).toHaveTextContent('Dar estrela no GitHub');
    for (const id of ['community-whatsapp', 'community-discord', 'community-github-star']) {
      expect(screen.getByTestId(id)).toHaveAttribute('target', '_blank');
      expect(screen.getByTestId(id)).toHaveAttribute('rel', 'noreferrer');
    }
  });
});
