import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PipelinePersonaChip } from '../pipeline-persona-chip';

const hrefFor = (id: string) => `/personas/${id}/pipeline`;

describe('PipelinePersonaChip', () => {
  it('renders nothing with fewer than two personas', () => {
    const { container } = render(
      <PipelinePersonaChip currentId="a" currentName="Ana" options={[{ id: 'a', name: 'Ana' }]} label="Trocar" hrefFor={hrefFor} />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('pipeline-persona-chip')).not.toBeInTheDocument();
  });

  it('shows the current persona on the trigger', () => {
    render(
      <PipelinePersonaChip
        currentId="a"
        currentName="Ana"
        options={[{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Beto' }]}
        label="Trocar persona"
        hrefFor={hrefFor}
      />,
    );
    const trigger = screen.getByTestId('pipeline-persona-chip');
    expect(trigger).toHaveTextContent('Ana');
    expect(trigger).toHaveAttribute('aria-label', 'Trocar persona');
    expect(trigger).toHaveAttribute('title', 'Trocar persona');
  });

  it('marks the current option and links every persona', async () => {
    render(
      <PipelinePersonaChip
        currentId="b"
        currentName="Beto"
        options={[{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Beto' }]}
        label="Trocar persona"
        hrefFor={hrefFor}
      />,
    );
    await userEvent.setup().click(screen.getByTestId('pipeline-persona-chip'));
    const current = await screen.findByTestId('pipeline-persona-option-b');
    expect(current).toHaveAttribute('href', '/personas/b/pipeline');
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(current.querySelector('span')).toHaveClass('bg-[#60a5fa]');
    const other = await screen.findByTestId('pipeline-persona-option-a');
    expect(other).toHaveAttribute('href', '/personas/a/pipeline');
    expect(other).not.toHaveAttribute('aria-current');
    expect(other.querySelector('span')).toHaveClass('bg-[#3a4a6b]');
  });
});
