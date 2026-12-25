import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PersonaWhopSection } from '../persona-whop-section';
import { PostWhopRevenue } from '../../posts/[id]/post-whop-revenue';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => (vars ? `${key}:${Object.values(vars).join('/')}` : key),
  }),
}));

function stubFetch(handler: (url: string) => unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () => handler(url),
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaWhopSection', () => {
  it('renders nothing without a persona', () => {
    const { container } = render(<PersonaWhopSection />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows connect form when disconnected and opens OAuth popup', async () => {
    stubFetch((url) =>
      url.includes('/connect') ? { authorizeUrl: 'https://api.whop.com/oauth/authorize?x=1' } : { connected: false },
    );
    const open = vi.fn();
    vi.stubGlobal('open', open);
    render(<PersonaWhopSection personaId="persona-1" />);
    const input = await screen.findByPlaceholderText('biz_...');
    fireEvent.change(input, { target: { value: 'biz_1' } });
    fireEvent.click(screen.getByText('persona.whopConnect'));
    await waitFor(() => expect(open).toHaveBeenCalled());
  });

  it('shows connected business, picked variant and revenue', async () => {
    stubFetch((url) =>
      url.includes('/sales')
        ? { byCurrency: [{ currency: 'usd', gross: '27.00', newSales: 3, renewals: 1 }] }
        : {
            connected: true,
            businessId: 'biz_1',
            businessName: 'CheckTheFilings',
            status: 'connected',
            pickedVariantId: 'plan_1',
          },
    );
    render(<PersonaWhopSection personaId="persona-1" />);
    expect(await screen.findByText('persona.whopConnected:CheckTheFilings')).toBeInTheDocument();
    expect(screen.getByText('persona.whopPickedVariant:plan_1')).toBeInTheDocument();
    expect(await screen.findByText(/27\.00 USD/)).toBeInTheDocument();
  });

  it('shows needs-reconnect warning', async () => {
    stubFetch((url) =>
      url.includes('/sales')
        ? { byCurrency: [] }
        : { connected: true, businessId: 'biz_1', status: 'needs_reconnect', pickedVariantId: null },
    );
    render(<PersonaWhopSection personaId="persona-1" />);
    expect(await screen.findByText('persona.whopNeedsReconnect')).toBeInTheDocument();
    expect(screen.getByText('persona.whopNoSales')).toBeInTheDocument();
  });
});

describe('PostWhopRevenue', () => {
  it('shows gross revenue for the post', async () => {
    stubFetch(() => ({ byCurrency: [{ currency: 'usd', gross: '9.00', newSales: 1, renewals: 0 }] }));
    render(<PostWhopRevenue personaId="persona-1" postId="post-1" />);
    expect(await screen.findByText(/9\.00 USD/)).toBeInTheDocument();
  });

  it('renders nothing without persona', () => {
    const { container } = render(<PostWhopRevenue personaId={null} postId="post-1" />);
    expect(container).toBeEmptyDOMElement();
  });
});
