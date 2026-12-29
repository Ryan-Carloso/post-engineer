import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import Landing from '@/app/landing/page';
import { LANDING_FAQ_ENTRIES } from '@/app/landing/faq-entries';
import { enDictionary, ptDictionary } from '@/lib/i18n';
import { META_PROVIDERS, PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import { PROVIDER_LABEL_KEYS } from '@/components/provider-icon';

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

const mockLandingGetSession = vi.fn();
const mockLandingOnAuthStateChange = vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } }));

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: { getSession: mockLandingGetSession, onAuthStateChange: mockLandingOnAuthStateChange },
  }),
}));

beforeEach(() => {
  mockLandingGetSession.mockReset();
  mockLandingGetSession.mockResolvedValue({ data: { session: null }, error: null });
});



describe('app/landing/page — Landing', () => {



  it('renders every public provider in the platform strip, without Meta providers', () => {
    render(<Landing />);
    for (const provider of PUBLIC_PROVIDERS) {
      expect(screen.getByText(PROVIDER_LABEL_KEYS[provider])).toBeInTheDocument();
    }
    for (const provider of META_PROVIDERS) {
      expect(screen.queryByText(PROVIDER_LABEL_KEYS[provider])).not.toBeInTheDocument();
    }
    expect(screen.getByText('landing.metaNote')).toBeInTheDocument();
    const note = screen.getByText('landing.metaNote');
    expect(note.closest('p')?.textContent).toBe('landing.metaNote');
    expect(note).toHaveAttribute('href', expect.stringContaining('https://wa.me/351962248268'));
  });


  it('shows hero persona samples on public networks only', () => {
    render(<Landing />);
    for (const name of ['Luna', 'Atlas', 'Nina']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    const heroNetworks: Record<string, string[]> = {
      Luna: ['fanvue', 'youtube'],
      Atlas: ['youtube', 'linkedin'],
      Nina: ['bluesky', 'pinterest'],
    };
    for (const [name, networks] of Object.entries(heroNetworks)) {
      const row = screen.getAllByText(name)[0]?.closest('li');
      if (!row) throw new Error(`no hero row for ${name}`);
      expect(within(row).getAllByRole('img').map((icon) => icon.getAttribute('aria-label'))).toEqual(networks);
    }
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

  it('renders how-it-works, pricing and final CTA copy from the extracted sections', () => {
    const { container } = render(<Landing />);
    const how = container.querySelector('#how') as HTMLElement;
    expect(how).not.toBeNull();
    for (const key of ['landing.howBadge', 'landing.howTitle', 'landing.howSubtitle']) {
      expect(within(how).getByText(key)).toBeInTheDocument();
    }
    for (const step of [1, 2, 3]) {
      expect(within(how).getByText(String(step))).toBeInTheDocument();
      expect(within(how).getByText(`landing.how${step}Title`)).toBeInTheDocument();
      expect(within(how).getByText(`landing.how${step}Hint`)).toBeInTheDocument();
    }
    const pricing = container.querySelector('#pricing') as HTMLElement;
    expect(pricing).not.toBeNull();
    for (const key of ['landing.pricingBadge', 'landing.pricingTitle', 'landing.pricingSubtitle']) {
      expect(within(pricing).getByText(key)).toBeInTheDocument();
    }
    expect(within(pricing).getByTestId('pricing-contact')).toBeInTheDocument();
    const finalCta = screen.getByText('landing.ctaFinalTitle').closest('section') as HTMLElement;
    expect(finalCta).not.toBeNull();
    expect(within(finalCta).getByText('landing.ctaFinalSubtitle')).toBeInTheDocument();
    expect(within(finalCta).getByText('landing.ctaFinalNote')).toBeInTheDocument();
    expect(within(finalCta).getByText('landing.heroCta').closest('a')).toHaveAttribute('href', '/login');
  });

  it('shows sign-in actions in the header for a signed-out visitor', async () => {
    render(<Landing />);
    await waitFor(() => expect(mockLandingGetSession).toHaveBeenCalled());
    expect(screen.getAllByText('landing.signIn').length).toBeGreaterThan(0);
    expect(screen.queryByText('landing.openDashboard')).not.toBeInTheDocument();
  });

  it('shows a dashboard action in the header for a signed-in visitor', async () => {
    mockLandingGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
    render(<Landing />);
    const dashboardLinks = await screen.findAllByText('landing.openDashboard');
    expect(dashboardLinks.length).toBeGreaterThan(0);
    for (const link of dashboardLinks) expect(link.closest('a')).toHaveAttribute('href', '/');
    expect(screen.queryByText('landing.signIn')).not.toBeInTheDocument();
  });
});
