import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { enDictionary, ptDictionary } from '@/lib/i18n';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import { PersonaPipelineEditor } from '../persona-pipeline-editor';

const locale = vi.hoisted(() => ({ value: 'en' as 'en' | 'pt' }));

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    nodes,
    onNodeClick,
    onNodesChange,
    children,
  }: {
    nodes?: Array<{ id: string }>;
    onNodeClick?: (event: unknown, node: { id: string }) => void;
    onNodesChange?: (changes: Array<{ type: string; id: string; position: { x: number; y: number } }>) => void;
    children?: ReactNode;
  }) => (
    <div data-testid="pipeline-flow">
      {nodes?.map((node) => (
        <button key={node.id} type="button" onClick={(event) => onNodeClick?.(event, node)}>
          {node.id}
        </button>
      ))}
      <button
        type="button"
        data-testid="pipeline-mock-move-ideas"
        onClick={() => onNodesChange?.([{ type: 'position', id: 'ideas', position: { x: 120, y: 80 } }])}
      >
        move ideas
      </button>
      {children}
    </div>
  ),
  Background: () => null,
  Controls: () => <div data-testid="pipeline-zoom" />,
  MiniMap: () => <div data-testid="pipeline-minimap" />,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
  BackgroundVariant: { Dots: 'dots' },
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => {
    const dictionary = locale.value === 'pt' ? ptDictionary : enDictionary;
    return {
      locale: locale.value,
      t: (key: string, vars?: Record<string, string | number>) => {
        const [section, name] = key.split('.');
        const template = (dictionary as unknown as Record<string, Record<string, string>>)[section]?.[name] ?? key;
        return template.replace(/\{(\w+)\}/g, (_match, variable: string) => String(vars?.[variable] ?? ''));
      },
    };
  },
}));

function pickStep(trigger: string, type: string) {
  fireEvent.keyDown(screen.getByTestId(trigger), { key: 'Enter' });
  fireEvent.click(screen.getByTestId(`pipeline-add-${type}`));
}

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PersonaPipelineEditor personaId={PERSONA_ID} />
    </QueryClientProvider>,
  );
}

describe('PersonaPipelineEditor', () => {
  beforeEach(() => {
    locale.value = 'en';
    const stored = defaultPersonaPipelineGraph();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as { nodes: unknown; edges: unknown };
          return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 2, nodes: body.nodes, edges: body.edges });
        }
        return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: null, nodes: stored.nodes, edges: stored.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: { ideas: { ready: 5, claimed: 0 } } });
      }),
    );
  });

  it('shows every node type, the minimap and a valid default graph', async () => {
    renderEditor();
    fireEvent.keyDown(await screen.findByTestId('pipeline-add-step'), { key: 'Enter' });
    expect(screen.getByTestId('pipeline-add-schedule')).toHaveTextContent(enDictionary.personaPipeline.nodeSchedule);
    expect(screen.getByTestId('pipeline-add-review')).toHaveTextContent(enDictionary.personaPipeline.nodeReview);
    expect(screen.getAllByRole('menuitem')).toHaveLength(8);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.getByTestId('pipeline-minimap')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-zoom')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-validation')).toHaveTextContent(enDictionary.personaPipeline.valid);
    expect(screen.getByTestId('pipeline-version')).toHaveTextContent(enDictionary.personaPipeline.unsaved);
  });

  it('saves the graph and disables the button while the request is pending', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          await gate;
          const body = JSON.parse(String(init.body)) as { nodes: unknown[]; edges: unknown };
          return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 3, nodes: body.nodes, edges: body.edges });
        }
        const stored = defaultPersonaPipelineGraph();
        return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 1, nodes: stored.nodes, edges: stored.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
      }),
    );
    renderEditor();
    const save = await screen.findByTestId('pipeline-save');
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(save).toHaveTextContent(enDictionary.personaPipeline.saving);
    expect(screen.getByTestId('pipeline-add-step')).toBeDisabled();
    release?.();
    await waitFor(() => expect(screen.getByTestId('pipeline-saved')).toHaveTextContent(enDictionary.personaPipeline.saved));
  });

  it('blocks save after the schedule node is removed', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'schedule' }));
    fireEvent.click(screen.getByTestId('pipeline-remove-node'));
    expect(screen.getByTestId('pipeline-validation')).toHaveTextContent(enDictionary.personaPipeline.issueSchedule);
    expect(screen.getByTestId('pipeline-save')).toBeDisabled();
  });

  it('keeps the flow valid after a middle step is removed', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'generate' }));
    fireEvent.click(screen.getByTestId('pipeline-remove-node'));
    expect(screen.queryByRole('button', { name: 'generate' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'edit' })).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-validation')).toHaveTextContent(enDictionary.personaPipeline.valid);
  });

  it('edits the reject target with the shared select, not a native one', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'approve-cut' }));
    expect(screen.getByTestId('pipeline-reject-target')).toHaveAttribute('role', 'combobox');
    expect(document.querySelector('select')).toBeNull();
  });

  it('uses the Portuguese labels', async () => {
    locale.value = 'pt';
    renderEditor();
    expect(await screen.findByTestId('pipeline-add-step')).toHaveTextContent(ptDictionary.personaPipeline.addStep);
    expect(screen.getByTestId('pipeline-validation')).toHaveTextContent(ptDictionary.personaPipeline.valid);
    expect(screen.getByTestId('pipeline-save')).toHaveTextContent(ptDictionary.personaPipeline.save);
  });

  it('asks for a saved persona and shows a load error', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PersonaPipelineEditor personaId={null} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('pipeline-save-first')).toHaveTextContent(enDictionary.personaPipeline.saveFirst);

    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false }, { status: 500 })));
    renderEditor();
    expect(await screen.findByRole('alert')).toHaveTextContent(enDictionary.personaPipeline.loadError);
  });

  it('shows the saved version and a Portuguese save failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const stored = defaultPersonaPipelineGraph();
      if (init?.method === 'PUT') return Response.json({ success: false }, { status: 500 });
      return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 7, nodes: stored.nodes, edges: stored.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
    }));
    renderEditor();
    expect(await screen.findByTestId('pipeline-version')).toHaveTextContent('v7');
    fireEvent.click(screen.getByTestId('pipeline-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent(enDictionary.personaPipeline.saveError);

    locale.value = 'pt';
    renderEditor();
    fireEvent.click(await screen.findAllByTestId('pipeline-save').then((buttons) => buttons[1] ?? buttons[0]));
    expect((await screen.findAllByRole('alert')).at(-1)).toHaveTextContent(ptDictionary.personaPipeline.saveError);
  });

  it('adds a node and writes the edited role into the save body', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const stored = defaultPersonaPipelineGraph();
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 2, nodes: body.nodes, edges: body.edges });
      }
      return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: null, nodes: stored.nodes, edges: stored.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: { ideas: { ready: 5, claimed: 2 } } });
    }));
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'ideas' }));
    fireEvent.change(screen.getByTestId('pipeline-bot-role'), { target: { value: 'Researcher' } });
    fireEvent.change(screen.getByTestId('pipeline-lease'), { target: { value: '1.5' } });
    fireEvent.change(screen.getByTestId('pipeline-lease'), { target: { value: '20' } });
    fireEvent.click(screen.getByTestId('pipeline-save'));
    await screen.findByTestId('pipeline-saved');
    const saved = bodies.at(-1) as { nodes: Array<{ id: string; config: { botRole: string; claimLeaseMinutes: number } }> };
    expect(saved.nodes.find((node) => node.id === 'ideas')?.config).toMatchObject({ botRole: 'Researcher', claimLeaseMinutes: 20 });
    pickStep('pipeline-add-step', 'script');
    expect(await screen.findByRole('button', { name: 'script' })).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-validation')).toHaveTextContent(enDictionary.personaPipeline.valid);
    fireEvent.click(screen.getByTestId('pipeline-save'));
    await waitFor(() => expect(bodies).toHaveLength(2));
    const withStep = bodies.at(-1) as { edges: Array<{ source: string; target: string }> };
    expect(withStep.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'approve-cut', target: 'script' }),
      expect.objectContaining({ source: 'script', target: 'schedule' }),
    ]));
  });

  it('adds a review step with the reviewer role and saves it in the flow', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const stored = defaultPersonaPipelineGraph();
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 2, nodes: body.nodes, edges: body.edges });
      }
      return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: null, nodes: stored.nodes, edges: stored.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
    }));
    renderEditor();
    await screen.findByTestId('pipeline-add-step');
    pickStep('pipeline-add-step', 'review');
    expect(await screen.findByRole('button', { name: 'review' })).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-validation')).toHaveTextContent(enDictionary.personaPipeline.valid);
    fireEvent.click(screen.getByTestId('pipeline-save'));
    await screen.findByTestId('pipeline-saved');
    const saved = bodies.at(-1) as {
      nodes: Array<{ id: string; type: string; config: { botRole: string } }>;
      edges: Array<{ source: string; target: string }>;
    };
    expect(saved.nodes.find((node) => node.id === 'review')).toMatchObject({
      type: 'review',
      config: { botRole: enDictionary.personaPipeline.roleReviewer },
    });
    expect(saved.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'approve-cut', target: 'review' }),
      expect.objectContaining({ source: 'review', target: 'schedule' }),
    ]));
  });

  it('saves the position a node was dragged to', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const stored = defaultPersonaPipelineGraph();
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 2, nodes: body.nodes, edges: body.edges });
      }
      return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: null, nodes: stored.nodes, edges: stored.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
    }));
    renderEditor();
    fireEvent.click(await screen.findByTestId('pipeline-mock-move-ideas'));
    fireEvent.click(screen.getByTestId('pipeline-save'));
    await screen.findByTestId('pipeline-saved');
    const saved = bodies.at(-1) as { nodes: Array<{ id: string; position: { x: number; y: number } }> };
    expect(saved.nodes.find((node) => node.id === 'ideas')?.position).toEqual({ x: 120, y: 80 });
  });
});
