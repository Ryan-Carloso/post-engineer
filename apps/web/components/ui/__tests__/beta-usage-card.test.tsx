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

import { WHATSAPP_GROUP_URL } from '@/lib/public-links';
import { BetaUsageCard, type BetaUsageState } from '../beta-usage-card';

const RESET = new Date('2026-12-01T00:00:00.000Z');

function renderCard(state: BetaUsageState, locale: 'en' | 'pt' = 'en') {
  localeRef.current = locale;
  return render(<BetaUsageCard state={state} />);
}

describe('BetaUsageCard', () => {
  it('shows the month count against the limit on one line, in English', () => {
    renderCard({ kind: 'admitted', published: 37, limit: 200, resetsAt: RESET });
    expect(screen.getByTestId('beta-usage-count')).toHaveTextContent('37/200');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Free beta posts37/200');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '37');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '200');
    expect(screen.getByTestId('beta-usage-bar')).toHaveStyle({ width: '19%' });
  });

  it('shows the undecided limit as x in Portuguese', () => {
    renderCard({ kind: 'admitted', published: 37, limit: null, resetsAt: RESET }, 'pt');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Posts no beta grátis37/x');
  });

  it('shows the reset date only when the limit is near', () => {
    const { unmount } = renderCard({ kind: 'admitted', published: 37, limit: 200, resetsAt: RESET }, 'pt');
    expect(screen.getByTestId('beta-usage-card')).not.toHaveTextContent('Renova');
    unmount();
    renderCard({ kind: 'admitted', published: 190, limit: 200, resetsAt: RESET }, 'pt');
    expect(screen.getByTestId('beta-usage-card')).toHaveTextContent('Renova em 1 de dez.');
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
    expect(screen.getByTestId('beta-usage-bar')).toHaveClass('bg-destructive-solid');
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
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });


  it('sends an account waiting for a seat to the WhatsApp group in a new tab', () => {
    renderCard({ kind: 'waiting' }, 'pt');
    const link = screen.getByTestId('beta-waiting-group');
    expect(link).toHaveAttribute('href', WHATSAPP_GROUP_URL);
    expect(link).toHaveTextContent('Grupo WhatsApp');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });
});
