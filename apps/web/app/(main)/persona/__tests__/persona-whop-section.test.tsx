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

describe('PersonaWhopSection actions', () => {
  it('pick variant and disconnect post exact bodies and reload', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return {
          ok: true,
          json: async () =>
            url.includes('/sales')
              ? { byCurrency: [{ currency: 'eur', gross: '15.00', newSales: 2, renewals: 5 }] }
              : {
                connected: true,
                businessId: 'biz_1',
                businessName: null,
                status: 'connected',
                pickedVariantId: null,
              },
        };
      }),
    );
    render(<PersonaWhopSection personaId="persona-1" />);
    expect(await screen.findByText('persona.whopConnected:biz_1')).toBeInTheDocument();
    expect(screen.getByText(/15\.00 EUR/)).toBeInTheDocument();
    expect(screen.getByText('2 new')).toBeInTheDocument();
    expect(screen.getByText('5 renewals')).toBeInTheDocument();
    const pick = screen.getByText('persona.whopPickVariant');
    expect(pick).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('plan_...'), { target: { value: ' plan_9 ' } });
    expect(pick).toBeEnabled();
    fireEvent.click(pick);
    await waitFor(() =>
      expect(calls.some((call) => call.url === '/api/whop/pick-variant')).toBe(true),
    );
    const pickCall = calls.find((call) => call.url === '/api/whop/pick-variant');
    expect(pickCall?.init?.method).toBe('POST');
    expect(pickCall?.init?.body).toBe(JSON.stringify({ personaId: 'persona-1', variantId: 'plan_9' }));
    fireEvent.click(screen.getByText('persona.whopDisconnect'));
    await waitFor(() =>
      expect(calls.some((call) => call.url === '/api/whop/disconnect')).toBe(true),
    );
    const disconnectCall = calls.find((call) => call.url === '/api/whop/disconnect');
    expect(disconnectCall?.init?.body).toBe(JSON.stringify({ personaId: 'persona-1' }));
    expect(calls.filter((call) => call.url.includes('/api/whop/status'))).toHaveLength(3);
  });

  it('connect button disabled until business id, error shown on failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: !url.includes('/connect'),
        json: async () => ({ connected: false }),
      })),
    );
    render(<PersonaWhopSection personaId="persona-1" />);
    const button = await screen.findByText('persona.whopConnect');
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('biz_...'), { target: { value: 'biz_1' } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByText('persona.whopError')).toBeInTheDocument();
  });

  it('status fetch failure shows error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    render(<PersonaWhopSection personaId="persona-1" />);
    expect(await screen.findByText('persona.whopError')).toBeInTheDocument();
  });
});

describe('PersonaWhopSection exact rendering', () => {
  it('renders exact labels, hints and placeholders when disconnected', async () => {
    stubFetch(() => ({ connected: false }));
    render(<PersonaWhopSection personaId="persona-1" />);
    expect(await screen.findByText('persona.whopTitle')).toBeInTheDocument();
    expect(screen.getByText('persona.whopHint')).toBeInTheDocument();
    expect(screen.getByText('persona.whopBusinessId')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('biz_...')).toHaveValue('');
    expect(screen.queryByText('persona.whopError')).not.toBeInTheDocument();
    expect(screen.queryByText('persona.whopRevenue')).not.toBeInTheDocument();
    expect(screen.queryByText('persona.whopDisconnect')).not.toBeInTheDocument();
  });

  it('renders exact connected labels without reconnect warning', async () => {
    stubFetch((url) =>
      url.includes('/sales')
        ? { byCurrency: [] }
        : { connected: true, businessId: 'biz_1', businessName: 'Shop', status: 'connected', pickedVariantId: 'plan_1' },
    );
    render(<PersonaWhopSection personaId="persona-1" />);
    expect(await screen.findByText('persona.whopConnected:Shop')).toBeInTheDocument();
    expect(screen.getByText('persona.whopPickedVariant:plan_1')).toBeInTheDocument();
    expect(screen.getByText('persona.whopVariantId')).toBeInTheDocument();
    expect(screen.getByText('persona.whopDisconnectHint')).toBeInTheDocument();
    expect(screen.getByText('persona.whopRevenue')).toBeInTheDocument();
    expect(screen.getByText('persona.whopNoSales')).toBeInTheDocument();
    expect(screen.queryByText('persona.whopNeedsReconnect')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('biz_...')).not.toBeInTheDocument();
  });

  it('post revenue exact labels and null byCurrency does not crash', async () => {
    stubFetch(() => ({ byCurrency: null }));
    render(<PostWhopRevenue personaId="persona-1" postId="post-1" />);
    expect(await screen.findByText('persona.whopNoSales')).toBeInTheDocument();
    expect(screen.getByText('persona.whopRevenue')).toBeInTheDocument();
  });
});
