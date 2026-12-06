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
    children,
  }: {
    nodes?: Array<{ id: string }>;
    onNodeClick?: (event: unknown, node: { id: string }) => void;
    children?: ReactNode;
  }) => (
    <div data-testid="pipeline-flow">
      {nodes?.map((node) => (
        <button key={node.id} type="button" onClick={(event) => onNodeClick?.(event, node)}>
          {node.id}
        </button>
      ))}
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
          return Response.json({ success: true, version: 2, nodes: body.nodes, edges: body.edges });
        }
        return Response.json({ success: true, version: null, nodes: stored.nodes, edges: stored.edges, counts: { ideas: { ready: 5, claimed: 0 } } });
      }),
    );
  });

  it('shows the six node types, the minimap and a valid default graph', async () => {
    renderEditor();
    expect(await screen.findByTestId('pipeline-palette-schedule')).toHaveTextContent(enDictionary.personaPipeline.nodeSchedule);
    expect(screen.getByTestId('pipeline-palette-ideas')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-palette-script')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-palette-human_approval')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-palette-generate')).toBeInTheDocument();
    expect(screen.getByTestId('pipeline-palette-edit')).toBeInTheDocument();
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
          return Response.json({ success: true, version: 3, nodes: body.nodes, edges: body.edges });
        }
        const stored = defaultPersonaPipelineGraph();
        return Response.json({ success: true, version: 1, nodes: stored.nodes, edges: stored.edges, counts: {} });
      }),
    );
    renderEditor();
    const save = await screen.findByTestId('pipeline-save');
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(save).toHaveTextContent(enDictionary.personaPipeline.saving);
    expect(screen.getByTestId('pipeline-palette-ideas')).toBeDisabled();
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

  it('uses the Portuguese labels', async () => {
    locale.value = 'pt';
    renderEditor();
    expect(await screen.findByTestId('pipeline-palette-ideas')).toHaveTextContent(ptDictionary.personaPipeline.nodeIdeas);
    expect(screen.getByTestId('pipeline-validation')).toHaveTextContent(ptDictionary.personaPipeline.valid);
  });
});
