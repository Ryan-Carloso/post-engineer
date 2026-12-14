import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { NodeProps } from '@xyflow/react';
import { pipelineNodeTypes, type PipelineFlowNode } from '../pipeline-flow-node';
import { PIPELINE_NODE_HEX, PIPELINE_NODE_STRIPE, PIPELINE_NODE_TINT } from '../pipeline-node-meta';

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: 'en', t: (key: string) => key }) }));

vi.mock('@xyflow/react', () => ({
  Handle: ({ type, position, id }: { type: string; position: string; id?: string }) => {
    const testId = 'handle-' + type + (id === undefined ? '' : '-' + id);
    return <span data-testid={testId} data-position={position} />;
  },
  Position: { Left: 'left', Right: 'right' },
  NodeResizeControl: () => null,
  BaseEdge: () => null,
  EdgeLabelRenderer: () => null,
  getBezierPath: () => ['', 0, 0],
}));

function cardProps(overrides: Partial<PipelineFlowNode['data']> & { selected?: boolean }): NodeProps<PipelineFlowNode> {
  const data: PipelineFlowNode['data'] = {
    nodeType: 'ideas',
    title: 'Ideas',
    botRole: 'Ideator',
    readyLabel: '1 ready',
    claimedLabel: '2 claimed',
    claimed: 0,
    ...overrides,
  };
  return {
    id: data.nodeType,
    data,
    selected: overrides.selected === true,
    type: 'pipeline',
    dragging: false,
    zIndex: 0,
    selectable: true,
    deletable: false,
    draggable: true,
    isConnectable: true,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
  };
}

describe('PipelineFlowCard', () => {
  it('shows the stripe, the role and a claimed chip only while work is claimed', () => {
    const Card = pipelineNodeTypes.pipeline;
    const { rerender } = render(<Card {...cardProps({ selected: true })} />);
    expect(screen.getByText('Ideas').parentElement?.parentElement?.parentElement?.className).toContain('ring-accent');
    expect(screen.getByText('Ideator')).toBeInTheDocument();
    expect(screen.getByText('1 ready')).toBeInTheDocument();
    expect(screen.queryByText('2 claimed')).toBeNull();
    expect(screen.getByTestId('handle-target')).toHaveAttribute('data-position', 'left');
    expect(screen.getByTestId('handle-source')).toHaveAttribute('data-position', 'right');
    expect(document.querySelector(`[class~="${PIPELINE_NODE_STRIPE.ideas}"]`)).not.toBeNull();

    rerender(<Card {...cardProps({ claimed: 2, selected: false })} />);
    expect(screen.getByText('2 claimed')).toHaveClass('bg-warning-soft', 'text-warning');
    expect(screen.getByText('Ideas').closest('.ring-accent')).toBeNull();
  });

  it('deletes its own step without also selecting it, and hides the button when locked', () => {
    const Card = pipelineNodeTypes.pipeline;
    const onRemove = vi.fn();
    const onCardClick = vi.fn();
    document.body.addEventListener('click', onCardClick);
    const { rerender } = render(<Card {...cardProps({ onRemove, removeLabel: 'Remove node' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove node: Ideas' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onCardClick).not.toHaveBeenCalled();
    document.body.removeEventListener('click', onCardClick);

    rerender(<Card {...cardProps({})} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers a plus button only on the sides that accept a step', () => {
    const Card = pipelineNodeTypes.pipeline;
    const onAddAfter = vi.fn();
    render(<Card {...cardProps({ onAddAfter, addAfterLabel: 'Add after' })} />);
    expect(screen.queryByTestId('pipeline-node-add-before-ideas')).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Add after: Ideas' }), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('pipeline-add-edit'));
    expect(onAddAfter).toHaveBeenCalledWith('edit');
  });

  it('uses one event stripe per node type', () => {
    expect(PIPELINE_NODE_STRIPE).toEqual({
      ideas: 'bg-[#60a5fa]',
      script: 'bg-[#34d399]',
      human_approval: 'bg-[#eab308]',
      generate: 'bg-[#a78bfa]',
      review: 'bg-[#22d3ee]',
      edit: 'bg-[#fb923c]',
      custom: 'bg-[#7c89ad]',
      schedule: 'bg-[#f472b6]',
    });
  });

  it('marks the review step as an external hand-off', () => {
    const Card = pipelineNodeTypes.pipeline;
    render(<Card {...cardProps({ nodeType: 'review', title: 'Drive review', externalLabel: 'external' })} />);
    expect(screen.getByTestId('pipeline-node-review')).toHaveAttribute('data-external', 'true');
    expect(screen.getByTestId('pipeline-node-review').className).toContain('border-dashed');
    expect(screen.getByTestId('pipeline-node-external-review')).toHaveTextContent('external');
  });

  it('keeps every other step on the solid border', () => {
    const Card = pipelineNodeTypes.pipeline;
    render(<Card {...cardProps({ nodeType: 'generate' })} />);
    expect(screen.getByTestId('pipeline-node-generate')).not.toHaveAttribute('data-external');
    expect(screen.getByTestId('pipeline-node-generate').className).not.toContain('border-dashed');
  });

  it('keeps the dashed border without an external label, and no chip', () => {
    const Card = pipelineNodeTypes.pipeline;
    render(<Card {...cardProps({ nodeType: 'review', title: 'Drive review' })} />);
    expect(screen.getByTestId('pipeline-node-review')).toHaveAttribute('data-external', 'true');
    expect(screen.getByTestId('pipeline-node-review').className).toContain('border-dashed');
    expect(screen.queryByTestId('pipeline-node-external-review')).toBeNull();
  });

  it('does not select the card when the plus button is clicked', () => {
    const Card = pipelineNodeTypes.pipeline;
    const onCardClick = vi.fn();
    document.body.addEventListener('click', onCardClick);
    render(<Card {...cardProps({ onAddAfter: vi.fn(), addAfterLabel: 'Add after' })} />);
    fireEvent.click(screen.getByTestId('pipeline-node-add-after-ideas'));
    document.body.removeEventListener('click', onCardClick);
    expect(onCardClick).not.toHaveBeenCalled();
  });

  it('renders human approval as an amber gate card with an approve pill', () => {
    const Card = pipelineNodeTypes.pipeline;
    const { rerender } = render(
      <Card
        {...cardProps({
          nodeType: 'human_approval',
          title: 'Human approval',
          botRole: 'Human',
          gateLabel: 'gate',
          gateApproveLabel: 'approve',
          gateScheduled: false,
          gateRejectHint: 'rejects → Ideas',
          routineLabel: 'routine · queue',
        })}
      />,
    );
    const card = screen.getByTestId('pipeline-node-human_approval');
    expect(card).toHaveAttribute('data-gate', 'true');
    expect(card.className).toContain('border-[rgba(234,179,8,0.45)]');
    expect(screen.getByText('gate')).toBeInTheDocument();
    expect(screen.getByText('approve')).toBeInTheDocument();
    expect(screen.getByText('rejects → Ideas')).toBeInTheDocument();
    expect(screen.getByText('routine · queue')).toBeInTheDocument();

    rerender(
      <Card
        {...cardProps({
          nodeType: 'human_approval',
          title: 'Human approval',
          botRole: 'Human',
          gateLabel: 'gate',
          gateApproveLabel: 'approve · schedule',
          gateScheduled: true,
        })}
      />,
    );
    expect(screen.getByText('approve · schedule')).toBeInTheDocument();
  });

  it('shows the instructions excerpt and routine line', () => {
    const Card = pipelineNodeTypes.pipeline;
    render(<Card {...cardProps({ instructions: 'Three hooks per day', routineLabel: 'routine · daily 09:00' })} />);
    expect(screen.getByText('Three hooks per day')).toBeInTheDocument();
    expect(screen.getByText('routine · daily 09:00')).toBeInTheDocument();
  });

  it('renders the parked gate items with their marks and the tally', () => {
    const Card = pipelineNodeTypes.pipeline;
    render(
      <Card
        {...cardProps({
          nodeType: 'human_approval',
          title: 'Human approval',
          botRole: 'Human',
          gateLabel: 'gate',
          gateApproveLabel: 'approve',
          gateScheduled: false,
          gateRejectHint: '✓ continues · ✕ discards',
          gateSummary: '1 approved · 1 discarded',
          gateLines: [
            { key: 'one', text: 'Rotina de sono em 3 passos', mark: 'check' },
            { key: 'two', text: 'Conta genérica', mark: 'cross' },
          ],
        })}
      />,
    );
    expect(screen.getByTestId('pipeline-node-gate-summary-human_approval')).toHaveTextContent('1 approved · 1 discarded');
    const items = screen.getByTestId('pipeline-node-gate-items-human_approval');
    expect(items).toHaveTextContent('Rotina de sono em 3 passos');
    expect(items).toHaveTextContent('Conta genérica');
    expect(items.querySelectorAll('svg')).toHaveLength(2);
    expect(items.querySelectorAll('[class*="text-[#6ee7aa]"]')).toHaveLength(1);
    expect(items.querySelectorAll('[class*="text-[#f87171]"]')).toHaveLength(1);
  });

  it('fills every card with a tint of its own step colour', () => {
    const Card = pipelineNodeTypes.pipeline;
    const fills = Object.values(PIPELINE_NODE_TINT).map((tint) => tint.fill);
    expect(new Set(fills).size).toBe(fills.length);
    const { rerender } = render(<Card {...cardProps({ nodeType: 'ideas' })} />);
    expect(screen.getByTestId('pipeline-node-ideas').className).toContain(PIPELINE_NODE_TINT.ideas.fill);
    rerender(<Card {...cardProps({ nodeType: 'schedule', title: 'Publish' })} />);
    expect(screen.getByTestId('pipeline-node-schedule').className).toContain(PIPELINE_NODE_TINT.schedule.fill);
    rerender(<Card {...cardProps({ nodeType: 'human_approval', title: 'Human approval', gateLabel: 'gate' })} />);
    expect(screen.getByTestId('pipeline-node-human_approval').className).toContain(PIPELINE_NODE_TINT.human_approval.fill);
  });
});

describe('pipeline node meta records', () => {
  it('pins the exact hex colour of every node type', () => {
    expect(PIPELINE_NODE_HEX).toEqual({
      ideas: '#60a5fa',
      script: '#34d399',
      human_approval: '#eab308',
      generate: '#a78bfa',
      review: '#22d3ee',
      edit: '#fb923c',
      custom: '#7c89ad',
      schedule: '#f472b6',
    });
  });

  it('pins the exact stripe class of every node type', () => {
    expect(PIPELINE_NODE_STRIPE).toEqual({
      ideas: 'bg-[#60a5fa]',
      script: 'bg-[#34d399]',
      human_approval: 'bg-[#eab308]',
      generate: 'bg-[#a78bfa]',
      review: 'bg-[#22d3ee]',
      edit: 'bg-[#fb923c]',
      custom: 'bg-[#7c89ad]',
      schedule: 'bg-[#f472b6]',
    });
  });

  it('pins the exact tint border, glow and fill of every node type', () => {
    expect(PIPELINE_NODE_TINT).toEqual({
      ideas: {
        border: 'border-[#2f4f78]',
        glow: 'shadow-[0_18px_40px_-24px_rgba(96,165,250,0.13)]',
        fill: 'bg-[#0a1420]',
      },
      script: {
        border: 'border-[rgba(52,211,153,0.45)]',
        glow: 'shadow-[0_18px_40px_-24px_rgba(52,211,153,0.05)]',
        fill: 'bg-[#08201a]',
      },
      human_approval: {
        border: 'border-[rgba(234,179,8,0.45)]',
        glow: 'shadow-[0_0_0_1px_rgba(234,179,8,0.03),0_14px_36px_-20px_rgba(234,179,8,0.05)]',
        fill: 'bg-[linear-gradient(180deg,rgba(58,44,10,0.72),#120e05_70%)]',
      },
      generate: {
        border: 'border-[#4c3a75]',
        glow: 'shadow-[0_18px_40px_-24px_rgba(167,139,250,0.13)]',
        fill: 'bg-[#100d1c]',
      },
      review: {
        border: 'border-[rgba(34,211,238,0.45)]',
        glow: 'shadow-[0_18px_40px_-24px_rgba(34,211,238,0.05)]',
        fill: 'bg-[#07202b]',
      },
      edit: {
        border: 'border-[rgba(251,146,60,0.6)]',
        glow: 'shadow-[0_18px_40px_-24px_rgba(251,146,60,0.06)]',
        fill: 'bg-[#1f1207]',
      },
      custom: {
        border: 'border-[#3a3a3a]',
        glow: 'shadow-[0_18px_40px_-24px_rgba(124,137,173,0.1)]',
        fill: 'bg-[#11141c]',
      },
      schedule: {
        border: 'border-[#6d3355]',
        glow: 'shadow-[0_18px_40px_-24px_rgba(244,114,182,0.13)]',
        fill: 'bg-[#170c12]',
      },
    });
  });
});
