import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LandingComparison } from '@/app/landing/comparison';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t, locale: 'en', setLocale: vi.fn() }) };
});

const COMPETITOR_LINKS = [
  ['Postiz', 'https://postiz.com/pricing'],
  ['Post Bridge', 'https://www.post-bridge.com/pricing'],
  ['Buffer', 'https://buffer.com/pricing'],
  ['Blotato', 'https://www.blotato.com/pricing'],
];

function rowValues(label: string): (string | null)[] {
  const row = screen.getByText(label).closest('tr');
  const cells = [...(row?.querySelectorAll('td') ?? [])];
  return cells.map((cell) => cell.textContent);
}

describe('LandingComparison', () => {
  it('names the feature column, Post Engineer and every competitor, in order', () => {
    render(<LandingComparison />);
    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((header) => header.textContent)).toEqual([
      'landing.comparisonFeature',
      'Post Engineer',
      ...COMPETITOR_LINKS.map(([name]) => name),
    ]);
  });

  it('lists one row per claim, without the removed self-host row', () => {
    render(<LandingComparison />);
    const rowLabels = screen
      .getAllByRole('rowheader')
      .map((header) => header.textContent);
    expect(rowLabels).toEqual([
      'landing.comparisonCheapest',
      'landing.comparisonNetworks',
      'landing.comparisonFanvue',
      'landing.comparisonTikTokX',
      'landing.comparisonOpenSource',
    ]);
    expect(screen.queryByText('landing.comparisonSelfHost')).toBeNull();
  });

  it('prices every competitor per month and Blotato per channel', () => {
    render(<LandingComparison />);
    expect(rowValues('landing.comparisonCheapest')).toEqual([
      'landing.comparisonFree',
      'US$ 29landing.comparisonPerMonth',
      'US$ 39landing.comparisonPerMonth',
      'US$ 5landing.comparisonPerMonthlanding.comparisonPerChannel',
      'US$ 29landing.comparisonPerMonth',
    ]);
  });

  it('counts the public providers instead of hardcoding them', () => {
    render(<LandingComparison />);
    expect(rowValues('landing.comparisonNetworks')).toEqual([
      String(PUBLIC_PROVIDERS.length),
      '30+',
      '10',
      '12',
      '12',
    ]);
  });

  it('marks Fanvue as ours alone and TikTok/X as the only gap', () => {
    render(<LandingComparison />);
    expect(rowValues('landing.comparisonFanvue')).toEqual([
      'landing.comparisonYes',
      'landing.comparisonNo',
      'landing.comparisonNo',
      'landing.comparisonNo',
      'landing.comparisonNo',
    ]);
    expect(rowValues('landing.comparisonTikTokX')).toEqual([
      'landing.comparisonNo',
      'landing.comparisonYes',
      'landing.comparisonYes',
      'landing.comparisonYes',
      'landing.comparisonYes',
    ]);
  });

  it('names the licences each tool ships under', () => {
    render(<LandingComparison />);
    expect(rowValues('landing.comparisonOpenSource')).toEqual([
      'Apache 2.0',
      'AGPL-3.0',
      'landing.comparisonNo',
      'landing.comparisonNo',
      'landing.comparisonNo',
    ]);
  });

  it('links every competitor source and keeps the note and sources list', () => {
    render(<LandingComparison />);
    for (const [name, href] of COMPETITOR_LINKS) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noreferrer');
    }
    expect(screen.getByText('landing.comparisonSources', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('landing.comparisonNote')).toBeInTheDocument();
    expect(screen.getByText('landing.comparisonSwipe')).toBeInTheDocument();
    expect(screen.getByText('landing.comparisonBadge')).toBeInTheDocument();
    expect(screen.getByText('landing.comparisonSubtitle')).toBeInTheDocument();
  });
});
