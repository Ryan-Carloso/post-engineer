import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import Landing from '@/app/landing/page';
import { LANDING_FAQ_ENTRIES } from '@/app/landing/faq-entries';
import { enDictionary } from '@/lib/i18n/en';
import { ptDictionary } from '@/lib/i18n/pt';
import { META_PROVIDERS, PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import { PROVIDER_BRANDS } from '@/components/provider-brand-icon';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t, locale: 'pt', setLocale: vi.fn() }) };
});

vi.mock('@/components/ui/pricing-contact', () => ({
  PricingContactCard: () => <div data-testid="pricing-contact" />,
}));

vi.mock('@/components/site-footer', () => ({
  default: () => <div />,
}));

const COMPETITORS = ['Postiz', 'Post Bridge', 'Buffer', 'Blotato'];

describe('app/landing/page — Landing', () => {
  it('renders the brand logo in the header and hero mockup (not the legacy bolt mark)', () => {
    render(<Landing />);
    expect(screen.getAllByTestId('app-logo')).toHaveLength(2);
  });

  it('renders the beta pricing contact card instead of token pack prices', () => {
    render(<Landing />);
    expect(screen.getByTestId('pricing-contact')).toBeInTheDocument();
    expect(screen.getByText('landing.pricingTitle')).toBeInTheDocument();
  });

  it('uses the persona hero and its call to action', () => {
    render(<Landing />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('landing.title');
    expect(screen.getByText('landing.badge')).toBeInTheDocument();
    expect(screen.getAllByText('landing.heroCta').length).toBeGreaterThan(0);
  });

  it('renders every public provider in the platform strip, without Meta providers', () => {
    render(<Landing />);
    for (const provider of PUBLIC_PROVIDERS) {
      expect(screen.getByText(PROVIDER_BRANDS[provider].labelKey)).toBeInTheDocument();
    }
    for (const provider of META_PROVIDERS) {
      expect(screen.queryByText(PROVIDER_BRANDS[provider].labelKey)).not.toBeInTheDocument();
    }
    expect(screen.getByText('landing.metaNote')).toBeInTheDocument();
    const note = screen.getByText('landing.metaNote');
    expect(note.closest('p')?.textContent).toBe('landing.metaNote');
    expect(note).toHaveAttribute('href', expect.stringContaining('https://wa.me/351962248268'));
  });

  it('keeps the closing card on one theme-aware color and the source links aligned', () => {
    render(<Landing />);
    const card = screen.getByText('landing.ctaFinalTitle').parentElement;
    expect(card).toHaveClass('bg-brand-soft');
    expect(card?.parentElement).toHaveClass('py-20');
    expect(card?.className).not.toMatch(/gradient|bg-linear|#ffeceb/);
    expect(screen.getByRole('link', { name: 'Postiz' })).toHaveClass('inline-flex', 'items-center');
  });

  it('shows hero persona samples on public networks only', () => {
    render(<Landing />);
    for (const name of ['Luna', 'Atlas', 'Nina']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('Fanvue')).toBeInTheDocument();
    expect(screen.queryByText('Instagram')).not.toBeInTheDocument();
    const lunaPost = screen.getByText('Fanvue').closest('div')?.parentElement;
    expect(lunaPost).not.toBeNull();
    expect(within(lunaPost as HTMLElement).getByText('landing.mockPending')).toBeInTheDocument();
    expect(within(lunaPost as HTMLElement).getByText('Luna')).toBeInTheDocument();
    const atlasPost = screen.getByText('YouTube', { selector: 'p' }).closest('div')?.parentElement;
    expect(atlasPost).not.toBeNull();
    expect(within(atlasPost as HTMLElement).getByText('landing.mockScheduled')).toBeInTheDocument();
    expect(within(atlasPost as HTMLElement).getByText('Atlas')).toBeInTheDocument();
    const heroNetworks: Record<string, { tone: string; networks: string[] }> = {
      Luna: { tone: 'bg-brand', networks: ['fanvue', 'youtube'] },
      Atlas: { tone: 'bg-[#6366f1]', networks: ['youtube', 'linkedin'] },
      Nina: { tone: 'bg-[#10b981]', networks: ['bluesky', 'pinterest'] },
    };
    for (const [name, sample] of Object.entries(heroNetworks)) {
      const row = screen.getAllByText(name)[0]?.parentElement?.parentElement;
      expect(row).not.toBeNull();
      expect((row as HTMLElement).querySelector('span.rounded-full')).toHaveClass(sample.tone);
      for (const network of sample.networks) {
        expect(within(row as HTMLElement).getByRole('img', { name: network })).toBeInTheDocument();
      }
    }
  });

  it('renders the five differentiators with their titles, hints and icon background', () => {
    render(<Landing />);
    const keys = ['featurePersonas', 'featureBible', 'featurePipeline', 'featureApproval', 'featureMetrics'] as const;
    for (const key of keys) {
      expect(screen.getByText(`landing.${key}`)).toBeInTheDocument();
      expect(screen.getByText(`landing.${key}Hint`)).toBeInTheDocument();
      const card = screen.getByText(`landing.${key}`).closest('div')?.parentElement;
      expect(card?.querySelector('span')).toHaveClass('bg-[#eef2ff]');
      expect(card?.querySelector('svg')).toBeInTheDocument();
    }
    const title = screen.getByText('landing.featurePersonas');
    const card = title.closest('div')?.parentElement;
    expect(card?.querySelector('span')).toHaveClass('bg-[#eef2ff]');
  });

  it('renders the comparison table for Post Engineer and every competitor', () => {
    render(<Landing />);
    expect(screen.getByRole('columnheader', { name: 'Post Engineer' })).toBeInTheDocument();
    for (const competitor of COMPETITORS) {
      expect(screen.getByRole('columnheader', { name: competitor })).toBeInTheDocument();
    }
    expect(screen.getByText('landing.comparisonNetworks')).toBeInTheDocument();
  });

  it('admits in the comparison that TikTok and X are not supported yet', () => {
    render(<Landing />);
    const row = screen.getByText('landing.comparisonTikTokX').closest('tr');
    const cells = [...(row?.querySelectorAll('td') ?? [])];
    expect(cells.map((cell) => cell.textContent)).toEqual([
      'landing.comparisonNo',
      'landing.comparisonYes',
      'landing.comparisonYes',
      'landing.comparisonYes',
      'landing.comparisonYes',
    ]);
  });

  it('renders every FAQ entry from the shared list', () => {
    render(<Landing />);
    expect(document.querySelectorAll('details')).toHaveLength(LANDING_FAQ_ENTRIES.length);
    for (const entry of LANDING_FAQ_ENTRIES) {
      expect(screen.getByText(`landing.${entry.question}`)).toBeInTheDocument();
      expect(screen.getByText(`landing.${entry.answer}`)).toBeInTheDocument();
    }
  });

  it('shows no fabricated reach, follower or rating proof', () => {
    const { container } = render(<Landing />);
    expect(container.textContent).not.toMatch(/\+68%|125\.4K|12\.6K|\+32%|\+40%|↑/);
    expect(container.querySelector('svg path[d^="M10 1.5"]')).toBeNull();
  });

  it('does not render the removed +500 creators claim anywhere', () => {
    render(<Landing />);
    expect(screen.queryByText('landing.socialProof')).toBeNull();
    expect(screen.queryByText(/500/)).toBeNull();
  });

  it('states no creator count in either locale dictionary', () => {
    for (const dictionary of [ptDictionary, enDictionary]) {
      expect(dictionary.landing.ctaFinalSubtitle).not.toMatch(/centenas|hundreds|500|já agendam|already scheduling/);
    }
  });
});
