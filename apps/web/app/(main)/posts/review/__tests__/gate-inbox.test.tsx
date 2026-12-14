import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string | number>) =>
      vars === undefined ? key : `${key} ${JSON.stringify(vars)}`,
  }),
}));

import { GateInbox } from '../gate-inbox';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';

const PERSONA = '11111111-1111-4111-8111-111111111111';

function gateItem(overrides: Partial<PipelineGateItem> = {}): PipelineGateItem {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    personaId: PERSONA,
    pipelineId: '22222222-2222-4222-8222-222222222222',
    parentItemId: null,
    pipelineVersion: 2,
    nodeId: 'gate',
    status: 'ready',
    claimExpiresAt: null,
    claimToken: null,
    loopCount: 0,
    rejectComments: [],
    output: { text: 'Script ready', links: ['https://x.invalid/a'], media: [{ url: 'https://x.invalid/v.mp4', kind: 'video' }] },
    createdAt: '2026-01-01T10:00:00.000Z',
    nodeLabel: 'Owner gate',
    overdue: false,
    ...overrides,
  };
}

function renderInbox(items: PipelineGateItem[]) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, items }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GateInbox personaNameById={new Map([[PERSONA, 'Persona One']])} personaFallback="Persona" />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe('GateInbox', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the items parked at a gate with the payload and the persona', async () => {
    renderInbox([gateItem()]);

    expect(await screen.findByText('Persona One')).toBeInTheDocument();
    expect(screen.getByTestId('gate-node')).toHaveTextContent('Owner gate');
    expect(screen.getByTestId('gate-payload-text')).toHaveTextContent('Script ready');
    expect(screen.getAllByTestId('gate-payload-link').map((node) => node.getAttribute('href'))).toEqual([
      'https://x.invalid/a',
      'https://x.invalid/v.mp4',
    ]);
    expect(screen.queryByTestId('gate-overdue')).not.toBeInTheDocument();
  });

  it('drops payload links that are not http or https', async () => {
    renderInbox([
      gateItem({
        output: {
          text: 'Script ready',
          links: ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==', 'https://x.invalid/ok'],
          media: [{ url: 'vbscript:msgbox', kind: 'video' }],
        },
      }),
    ]);

    expect(await screen.findByText('Script ready')).toBeInTheDocument();
    expect(screen.getAllByTestId('gate-payload-link').map((node) => node.getAttribute('href'))).toEqual([
      'https://x.invalid/ok',
    ]);
  });

  it('flags an item waiting more than a day', async () => {
    renderInbox([gateItem({ overdue: true })]);

    expect(await screen.findByTestId('gate-overdue')).toBeInTheDocument();
  });

  it('answers an empty gate with the empty state', async () => {
    renderInbox([]);

    expect(await screen.findByTestId('gate-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('gate-item')).not.toBeInTheDocument();
  });

  it('asks the API before it decides', async () => {
    const fetchMock = renderInbox([gateItem()]);
    fireEvent.click(await screen.findByTestId('gate-approve'));

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(1));
    const call = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(call[0]).toBe('/api/pipeline/decide');
    expect(JSON.parse(String(call[1].body))).toEqual({
      itemId: '33333333-3333-4333-8333-333333333333',
      nodeId: 'gate',
      decision: 'approve',
    });
  });

  it('sends the reject comment when the owner writes one', async () => {
    const fetchMock = renderInbox([gateItem()]);
    fireEvent.click(await screen.findByTestId('gate-reject'));
    fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: '  fix the hook  ' } });
    fireEvent.click(screen.getByTestId('gate-confirm-reject'));

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(1));
    const call = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(call[0]).toBe('/api/pipeline/decide');
    expect(JSON.parse(String(call[1].body))).toEqual({
      itemId: '33333333-3333-4333-8333-333333333333',
      nodeId: 'gate',
      decision: 'reject',
      comment: 'fix the hook',
    });
  });

  it('keeps confirm disabled while the reject comment is blank', async () => {
    renderInbox([gateItem()]);
    fireEvent.click(await screen.findByTestId('gate-reject'));

    expect(screen.getByTestId('gate-confirm-reject')).toBeDisabled();
    fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: '   ' } });
    expect(screen.getByTestId('gate-confirm-reject')).toBeDisabled();
    fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: 'fix the hook' } });
    expect(screen.getByTestId('gate-confirm-reject')).toBeEnabled();
  });

  it('lets the owner back out of a rejection', async () => {
    renderInbox([gateItem()]);
    fireEvent.click(await screen.findByTestId('gate-reject'));
    fireEvent.click(screen.getByTestId('gate-cancel'));

    expect(await screen.findByTestId('gate-approve')).toBeInTheDocument();
  });

  it('shows the load error with a retry', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <GateInbox personaNameById={new Map()} personaFallback="Persona" />
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId('gate-load-error')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('gate-retry'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('shows the decision error when the API refuses', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/api/pipeline/decide')
        ? new Response(JSON.stringify({ success: false }), { status: 403 })
        : new Response(JSON.stringify({ success: true, items: [gateItem()] }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <GateInbox personaNameById={new Map()} personaFallback="Persona" />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByTestId('gate-approve'));

    expect(await screen.findByTestId('gate-error')).toBeInTheDocument();
  });
});
