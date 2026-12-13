import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PipelinePalette } from '../pipeline-palette';

const items = [
  { type: 'ideas' as const, label: 'Ideias' },
  { type: 'script' as const, label: 'Roteiro' },
  { type: 'human_approval' as const, label: 'gate · aprovar' },
];

describe('PipelinePalette', () => {
  it('lists one button per node type and reports the picked one', () => {
    const onAdd = vi.fn();
    render(
      <PipelinePalette
        title="Adicionar ao canvas"
        hint="etapas e gates"
        groupLabel="Tipos de passo"
        items={items}
        disabled={false}
        onAdd={onAdd}
      />,
    );
    expect(screen.getByTestId('pipeline-palette')).toHaveTextContent('Adicionar ao canvas');
    expect(screen.getByTestId('pipeline-palette-add-ideas')).toHaveTextContent('Ideias');
    expect(screen.getByTestId('pipeline-palette-add-script')).toHaveTextContent('Roteiro');
    expect(screen.getByTestId('pipeline-palette-add-human_approval')).toHaveTextContent('gate · aprovar');
    fireEvent.click(screen.getByTestId('pipeline-palette-add-script'));
    expect(onAdd).toHaveBeenCalledWith('script');
  });

  it('disables its buttons while a save is pending', () => {
    render(
      <PipelinePalette
        title="Add to canvas"
        hint="steps"
        groupLabel="Step types"
        items={items}
        disabled
        onAdd={vi.fn()}
      />,
    );
    for (const item of items) {
      expect(screen.getByTestId(`pipeline-palette-add-${item.type}`)).toBeDisabled();
    }
  });
});
