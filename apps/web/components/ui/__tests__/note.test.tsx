import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { Note } from '../note';

describe('Note', () => {
  it('renders the title and message in the warning tone by default', () => {
    render(<Note title="Aviso" message="Texto da nota." testId="note" />);
    expect(screen.getByTestId('note').className).toContain('bg-warning-soft');
    expect(screen.getByText('Aviso')).toBeTruthy();
    expect(screen.getByText('Texto da nota.')).toBeTruthy();
  });

  it('renders the info tone without a title', () => {
    render(<Note tone="info" message="Só a mensagem." testId="note" />);
    expect(screen.getByTestId('note').className).toContain('bg-info-soft');
    expect(screen.getByText('Só a mensagem.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders the info tone title when both are given', () => {
    render(<Note tone="info" title="Info" message="Detalhe." testId="note" />);
    expect(screen.getByTestId('note').className).toContain('bg-info-soft');
    expect(screen.getByText('Info').className).toContain('text-info');
    expect(screen.getByText('Detalhe.')).toBeTruthy();
  });

  it('renders a dismissible note without a title', () => {
    const onDismiss = vi.fn();
    render(<Note message="Sem título." onDismiss={onDismiss} dismissLabel="Dispensar" />);
    fireEvent.click(screen.getByRole('button', { name: 'Dispensar' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('calls onDismiss from the close button', () => {
    const onDismiss = vi.fn();
    render(<Note title="Aviso" message="Texto." onDismiss={onDismiss} dismissLabel="Fechar" />);
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
