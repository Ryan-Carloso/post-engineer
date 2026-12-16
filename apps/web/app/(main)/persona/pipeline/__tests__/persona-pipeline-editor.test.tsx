import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { enDictionary, ptDictionary } from '@/lib/i18n';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import { PersonaPipelineEditor } from '../persona-pipeline-editor';

const locale = vi.hoisted(() => ({ value: 'en' as 'en' | 'pt' }));
const capturedEdges = vi.hoisted(() => ({ current: [] as Array<{ id: string; label?: string; data?: { kind?: string } }> }));

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    nodes,
    edges,
    onNodeClick,
    onNodesChange,
    children,
  }: {
    nodes?: Array<{ id: string }>;
    edges?: Array<{ id: string; label?: string; data?: { kind?: string } }>;
    onNodeClick?: (event: unknown, node: { id: string }) => void;
    onNodesChange?: (changes: Array<{ type: string; id: string; position: { x: number; y: number } }>) => void;
    children?: ReactNode;
  }) => {
    capturedEdges.current = edges === undefined ? [] : edges;
    return (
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
    );
  },
  Background: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
  BackgroundVariant: { Dots: 'dots' },
}));

vi.mock('@/lib/pipeline-gate', () => ({
  usePipelineGateQuery: () => ({ data: [{ id: 'gate-item' }] }),
}));

vi.mock('@/lib/api', () => ({
  usePersonasQuery: () => ({ data: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Ana' }, { id: '22222222-2222-4222-8222-222222222222', name: 'Bruno' }] }),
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

  it('shows every node type and a valid default graph', async () => {
    renderEditor();
    fireEvent.keyDown(await screen.findByTestId('pipeline-add-step'), { key: 'Enter' });
    expect(screen.getByTestId('pipeline-add-schedule')).toHaveTextContent(enDictionary.personaPipeline.nodeSchedule);
    expect(screen.getByTestId('pipeline-add-review')).toHaveTextContent(enDictionary.personaPipeline.nodeReview);
    expect(screen.getAllByRole('menuitem')).toHaveLength(8);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.getByTestId('pipeline-zoom-controls')).toBeInTheDocument();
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

  it('offers no reject target control on a gate step', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'approve-cut' }));
    expect(screen.queryByTestId('pipeline-reject-target')).toBeNull();
  });

  it('uses the Portuguese labels', async () => {
    locale.value = 'pt';
    renderEditor();
    expect(await screen.findByTestId('pipeline-add-step')).toHaveTextContent(ptDictionary.personaPipeline.addNew);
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

  it('names the stage after the persona and keeps the canvas free of the approvals pill', async () => {
    renderEditor();
    expect(await screen.findByTestId('pipeline-title')).toHaveTextContent('Pipeline · Ana');
    expect(screen.queryByTestId('pipeline-approvals')).toBeNull();
    expect(screen.queryByTestId('pipeline-palette')).toBeNull();
    expect(screen.getByTestId('pipeline-legend')).toHaveTextContent(enDictionary.personaPipeline.legendDirect);
  });

  it('puts the back link, the persona selector and the new step button in the header row', async () => {
    renderEditor();
    const back = await screen.findByTestId('pipeline-back');
    expect(back).toHaveAttribute('href', `/personas/${PERSONA_ID}/identidade`);
    expect(back).toHaveAccessibleName(enDictionary.personaPipeline.back);
    expect(screen.getByTestId('pipeline-persona-chip')).toHaveTextContent('Ana');
    fireEvent.keyDown(screen.getByTestId('pipeline-persona-chip'), { key: 'Enter' });
    expect(await screen.findByTestId(`pipeline-persona-option-${PERSONA_ID}`)).toHaveAttribute('href', `/personas/${PERSONA_ID}/pipeline`);
    const addStep = screen.getByTestId('pipeline-add-step');
    expect(addStep).toHaveTextContent(enDictionary.personaPipeline.addNew);
    expect(screen.getByTestId('pipeline-stage').querySelector('header')).toContainElement(addStep);
    expect(screen.getByTestId('pipeline-stage').querySelector('header')).toContainElement(screen.getByTestId('pipeline-persona-chip'));
    expect(screen.getByTestId('pipeline-stage').querySelector('header')).toContainElement(screen.getByTestId('pipeline-view-toggle'));
  });

  it('shows the saved stamp as relative time after a save', async () => {
    renderEditor();
    fireEvent.click(await screen.findByTestId('pipeline-save'));
    await screen.findByTestId('pipeline-saved');
    expect(screen.getByTestId('pipeline-save-status')).toHaveTextContent(enDictionary.personaPipeline.savedNow);
    expect(screen.getByTestId('pipeline-save-status')).toHaveTextContent('saved · just now');
  });


  it('composes the header as an overlay inside the space surface', async () => {
    renderEditor();
    const stage = await screen.findByTestId('pipeline-stage');
    const canvas = screen.getByTestId('pipeline-canvas');
    const title = screen.getByTestId('pipeline-title');
    const spaceStyle = stage.querySelector('style');
    expect(spaceStyle?.textContent).toContain('background-color: #070914');
    expect(stage).toContainElement(canvas);
    expect(stage).toContainElement(title);
    expect(canvas).not.toContainElement(title);
    expect(canvas.parentElement?.className).toContain('absolute inset-0');
  });

  it('toggles the funnel into fullscreen and leaves with Escape', async () => {
    renderEditor();
    const stage = await screen.findByTestId('pipeline-stage');
    const toggle = screen.getByTestId('pipeline-fullscreen-toggle');
    expect(stage).toHaveAttribute('data-fullscreen', 'false');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggle);
    expect(stage).toHaveAttribute('data-fullscreen', 'true');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveAccessibleName(enDictionary.personaPipeline.exitFullscreen);
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(stage).toHaveAttribute('data-fullscreen', 'false'));
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(document.body.style.overflow).toBe('');
  });

  it('adds a step from the header menu into the graph', async () => {
    renderEditor();
    fireEvent.keyDown(await screen.findByTestId('pipeline-add-step'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('pipeline-add-script'));
    expect(await screen.findByRole('button', { name: 'script' })).toBeInTheDocument();
  });

  it('labels edges with the ready count only', async () => {
    renderEditor();
    await screen.findByTestId('pipeline-save');
    const label = (id: string) => capturedEdges.current.find((edge) => edge.id === id)?.label;
    expect(label('ideas-approve-idea')).toBe('5 enter');
    expect(label('approve-idea-generate')).toBeUndefined();
    expect(label('approve-cut-edit-reject')).toBeUndefined();
  });

  it('shows the unsaved template banner and one-click save sends default/Pipeline/true', async () => {
    const graph = defaultPersonaPipelineGraph();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          bodies.push(body);
          return Response.json({ success: true, pipeline: body.pipeline, name: body.name, isDefault: body.isDefault, version: 1, nodes: body.nodes, edges: body.edges });
        }
        return Response.json({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: null, nodes: graph.nodes, edges: graph.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
      }),
    );
    renderEditor();
    const banner = await screen.findByTestId('pipeline-unsaved-template');
    expect(banner).toHaveTextContent(
      enDictionary.personaPipeline.setupRecipeUnsavedTemplate.replace('{template}', 'default'),
    );
    fireEvent.click(screen.getByTestId('pipeline-save-template'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ pipeline: 'default', name: 'Pipeline', isDefault: true });
    expect(screen.getByTestId('pipeline-version')).toHaveTextContent('v1');
  });

  it('one-click template save keeps the loaded name and default flag', async () => {
    const graph = defaultPersonaPipelineGraph();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          bodies.push(body);
          return Response.json({ success: true, pipeline: body.pipeline, name: body.name, isDefault: body.isDefault, version: 1, nodes: body.nodes, edges: body.edges });
        }
        return Response.json({ success: true, pipeline: 'my-flow', name: 'My flow', isDefault: false, version: null, nodes: graph.nodes, edges: graph.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
      }),
    );
    renderEditor();
    fireEvent.click(await screen.findByTestId('pipeline-save-template'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ pipeline: 'default', name: 'My flow', isDefault: false });
  });

  it('normal save always sends the loaded pipeline, name and isDefault', async () => {
    const graph = defaultPersonaPipelineGraph();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          bodies.push(body);
          return Response.json({ success: true, pipeline: body.pipeline, name: body.name, isDefault: body.isDefault, version: 4, nodes: body.nodes, edges: body.edges });
        }
        return Response.json({ success: true, pipeline: 'my-flow', name: 'My flow', isDefault: false, version: 3, template: null, nodes: graph.nodes, edges: graph.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
      }),
    );
    renderEditor();
    fireEvent.click(await screen.findByTestId('pipeline-save'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ pipeline: 'my-flow', name: 'My flow', isDefault: false });
  });

  it('start-from-template picker replaces the local graph before saving', async () => {
    renderEditor();
    const picker = await screen.findByTestId('pipeline-template-picker');
    const user = userEvent.setup();
    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: 'Auto' }));
    expect(screen.queryByRole('button', { name: 'approve-idea' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'approve-cut' })).toBeNull();
    expect(await screen.findByTestId('pipeline-unsaved-template')).toHaveTextContent('auto');
  });

  it('saving preserves a reject loop loaded from the saved graph', async () => {
    const graph = structuredClone(defaultPersonaPipelineGraph());
    const gate = graph.nodes.find((node) => node.id === 'approve-cut');
    if (gate === undefined) throw new Error('approve-cut node missing');
    gate.config = { ...gate.config, rejectTargetId: 'edit', maxLoops: 2 };
    graph.edges.push({ id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' });
    const bodies: Array<{ nodes: Array<{ id: string; config: Record<string, unknown> }>; edges: Array<Record<string, unknown>> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as (typeof bodies)[number] & Record<string, unknown>;
          bodies.push(body);
          return Response.json({ success: true, pipeline: body.pipeline, name: body.name, isDefault: body.isDefault, version: 4, nodes: body.nodes, edges: body.edges });
        }
        return Response.json({ success: true, pipeline: 'my-flow', name: 'My flow', isDefault: false, version: 3, template: null, nodes: graph.nodes, edges: graph.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
      }),
    );
    renderEditor();
    fireEvent.click(await screen.findByTestId('pipeline-save'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]?.edges).toContainEqual({ id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' });
    expect(bodies[0]?.nodes.find((node) => node.id === 'approve-cut')?.config).toMatchObject({ rejectTargetId: 'edit', maxLoops: 2 });
  });

  it('start-from-template on a saved pipeline sends the template name and stays unsaved until saved', async () => {
    const graph = defaultPersonaPipelineGraph();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          bodies.push(body);
          return Response.json({ success: true, pipeline: body.pipeline, name: body.name, isDefault: body.isDefault, version: 4, nodes: body.nodes, edges: body.edges });
        }
        return Response.json({ success: true, pipeline: 'my-flow', name: 'My flow', isDefault: false, version: 3, template: null, nodes: graph.nodes, edges: graph.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: {} });
      }),
    );
    renderEditor();
    expect(await screen.findByTestId('pipeline-version')).toHaveTextContent('v3');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('pipeline-template-picker'));
    await user.click(await screen.findByRole('option', { name: 'Auto' }));
    expect(await screen.findByTestId('pipeline-unsaved-template')).toHaveTextContent('auto');
    expect(screen.getByTestId('pipeline-version')).toHaveTextContent(enDictionary.personaPipeline.unsaved);
    fireEvent.click(screen.getByTestId('pipeline-save-template'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ pipeline: 'auto', name: 'Auto', isDefault: false });
    await waitFor(() => expect(screen.getByTestId('pipeline-version')).toHaveTextContent('v4'));
    expect(screen.getByTestId('pipeline-template-name')).toHaveTextContent('auto');
  });

  it('claimable steps show the connect-agent recipe and gates show only the gate note', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'generate' }));
    const recipe = await screen.findByTestId('pipeline-step-recipe');
    expect(recipe).toHaveTextContent('pipeline_posts_write (action: claim)');
    expect(recipe).toHaveTextContent(PERSONA_ID);
    fireEvent.click(screen.getByRole('button', { name: 'approve-idea' }));
    expect(await screen.findByTestId('pipeline-gate-note')).toHaveTextContent(
      enDictionary.personaPipeline.setupRecipeGateOwnerOnly,
    );
    expect(screen.queryByTestId('pipeline-step-recipe')).toBeNull();
  });

  it('switches between the free and grid canvas views', async () => {
    renderEditor();
    const toggle = await screen.findByTestId('pipeline-view-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent(enDictionary.personaPipeline.viewGrid);
    expect(screen.getByText(enDictionary.personaPipeline.viewGrid)).toHaveClass('bg-[#26365a]');
    expect(screen.getByText(enDictionary.personaPipeline.viewFree)).not.toHaveClass('bg-[#26365a]');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(enDictionary.personaPipeline.viewFree)).toHaveClass('bg-[#26365a]');
    expect(screen.getByText(enDictionary.personaPipeline.viewGrid)).not.toHaveClass('bg-[#26365a]');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });
});
