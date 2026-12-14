import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    pipelineSlug: 'default',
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
    expect(screen.queryByTestId('gate-queue')).not.toBeInTheDocument();
    expect(screen.getByTestId('gate-count')).toHaveTextContent('posts.gateItemsCount {"count":0}');
  });

  it('shows the approvals header with the item count and the gate steps', async () => {
    renderInbox([
      gateItem(),
      gateItem({ id: '44444444-4444-4444-8444-444444444444', nodeId: 'approve-cut', nodeLabel: 'Final gate' }),
    ]);

    expect(await screen.findByTestId('gate-count')).toHaveTextContent('posts.gateItemsCount {"count":2}');
    expect(screen.getByTestId('gate-title')).toHaveTextContent('posts.gateTitle');
    expect(screen.getByTestId('gate-title')).toHaveTextContent('Owner gate');
    expect(screen.getByTestId('gate-title')).toHaveTextContent('Final gate');
  });

  it('counts the queue per gate step', async () => {
    renderInbox([
      gateItem(),
      gateItem({ id: '44444444-4444-4444-8444-444444444444' }),
      gateItem({ id: '55555555-5555-4555-8555-555555555555', nodeId: 'approve-cut', nodeLabel: 'Final gate' }),
    ]);

    const queue = await screen.findByTestId('gate-queue');
    const rows = within(queue).getAllByTestId('gate-queue-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Owner gate')).toBeInTheDocument();
    expect(within(rows[0]).getByTestId('gate-queue-count')).toHaveTextContent('2');
    expect(within(rows[1]).getByText('Final gate')).toBeInTheDocument();
    expect(within(rows[1]).getByTestId('gate-queue-count')).toHaveTextContent('1');
    expect(within(queue).getByText('posts.gateQueueTitle')).toBeInTheDocument();
    expect(within(queue).getByText('posts.gateQueueHintAgent')).toBeInTheDocument();
    expect(within(queue).getByText('posts.gateQueueHintMulti')).toBeInTheDocument();
  });

  it('keeps queue rows apart when two personas park items on the same node id', async () => {
    renderInbox([
      gateItem({ nodeId: 'approve-idea', nodeLabel: 'Ideia', personaId: '77777777-7777-4777-8777-777777777777' }),
      gateItem({ id: '44444444-4444-4444-8444-444444444444', nodeId: 'approve-idea', nodeLabel: 'Ideia' }),
      gateItem({ id: '55555555-5555-4555-8555-555555555555', nodeId: 'approve-idea', nodeLabel: 'Ideia' }),
    ]);

    const queue = await screen.findByTestId('gate-queue');
    const rows = within(queue).getAllByTestId('gate-queue-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByTestId('gate-queue-count')).toHaveTextContent('2');
    expect(within(rows[1]).getByTestId('gate-queue-count')).toHaveTextContent('1');
  });

  it('merges pipeline versions of the same step but splits different pipelines', async () => {
    renderInbox([
      gateItem({ id: '44444444-4444-4444-8444-444444444444', nodeLabel: 'Ideia', pipelineId: '88888888-8888-4888-8888-888888888888' }),
      gateItem({ id: '66666666-6666-4666-8666-666666666666', nodeLabel: 'Ideia' }),
      gateItem({ id: '55555555-5555-4555-8555-555555555555', nodeLabel: 'Ideia', pipelineSlug: 'promo' }),
    ]);

    const queue = await screen.findByTestId('gate-queue');
    const rows = within(queue).getAllByTestId('gate-queue-row');
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => within(row).getByTestId('gate-queue-count').textContent)).toEqual(['2', '1']);
  });

  it('breaks queue count ties by label and falls back for unnamed steps', async () => {
    renderInbox([
      gateItem({ nodeId: 'zeta', nodeLabel: 'Zeta' }),
      gateItem({ id: '44444444-4444-4444-8444-444444444444', nodeId: 'zeta', nodeLabel: 'Zeta' }),
      gateItem({ id: '55555555-5555-4555-8555-555555555555', nodeId: 'alpha', nodeLabel: 'Alpha' }),
      gateItem({ id: '66666666-6666-4666-8666-666666666666', nodeId: 'alpha', nodeLabel: 'Alpha' }),
      gateItem({ id: '77777777-7777-4777-8777-777777777777', nodeId: 'anon', nodeLabel: null }),
    ]);

    const queue = await screen.findByTestId('gate-queue');
    const rows = within(queue).getAllByTestId('gate-queue-row');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Alpha')).toBeInTheDocument();
    expect(within(rows[0]).getByTestId('gate-queue-count')).toHaveTextContent('2');
    expect(rows[0].querySelector('span')).toHaveClass('bg-[#fbbf24]');
    expect(within(rows[1]).getByText('Zeta')).toBeInTheDocument();
    expect(within(rows[2]).getByText('posts.gateNodeFallback')).toBeInTheDocument();
    expect(within(rows[2]).getByTestId('gate-queue-count')).toHaveTextContent('1');
  });

  it('confirms an approval on the card as soon as the API answers', async () => {
    renderInbox([gateItem()]);
    fireEvent.click(await screen.findByTestId('gate-approve'));

    const status = await screen.findByTestId('gate-decision-status');
    expect(status).toHaveAttribute('data-decision', 'approve');
    expect(status).toHaveTextContent('posts.gateApproved');
    expect(screen.getByTestId('gate-item')).toHaveClass('border-[#22c55e]');
    expect(screen.queryByTestId('gate-approve')).not.toBeInTheDocument();
  });

  it('confirms a rejection on the card with the reason', async () => {
    renderInbox([gateItem()]);
    fireEvent.click(await screen.findByTestId('gate-reject'));
    fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: 'fix the hook' } });
    fireEvent.click(screen.getByTestId('gate-confirm-reject'));

    const status = await screen.findByTestId('gate-decision-status');
    expect(status).toHaveAttribute('data-decision', 'reject');
    expect(status).toHaveTextContent('posts.gateRejectedWithComment {"comment":"fix the hook"}');
    expect(screen.getByTestId('gate-item')).toHaveClass('border-[#f87171]');
    expect(screen.queryByTestId('gate-reject')).not.toBeInTheDocument();
  });

  it('clears the feedback when the same item parks at the next gate', async () => {
    let decided = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/pipeline/decide')) {
        decided = true;
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      const item = decided ? gateItem({ nodeId: 'approve-cut', nodeLabel: 'Final gate' }) : gateItem();
      return new Response(JSON.stringify({ success: true, items: [item] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <GateInbox personaNameById={new Map([[PERSONA, 'Persona One']])} personaFallback="Persona" />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByTestId('gate-approve'));

    expect(await screen.findByTestId('gate-node')).toHaveTextContent('Final gate');
    expect(await screen.findByTestId('gate-approve')).toBeInTheDocument();
    expect(screen.queryByTestId('gate-decision-status')).not.toBeInTheDocument();
  });

  it('clears the feedback when the item comes back to the gate on another loop', async () => {
    let decided = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/pipeline/decide')) {
        decided = true;
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      const item = decided ? gateItem({ loopCount: 1 }) : gateItem();
      return new Response(JSON.stringify({ success: true, items: [item] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <GateInbox personaNameById={new Map([[PERSONA, 'Persona One']])} personaFallback="Persona" />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByTestId('gate-approve'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(await screen.findByTestId('gate-approve')).toBeInTheDocument();
    expect(screen.queryByTestId('gate-decision-status')).not.toBeInTheDocument();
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
    expect(screen.queryByTestId('gate-decision-status')).not.toBeInTheDocument();
  });
});
