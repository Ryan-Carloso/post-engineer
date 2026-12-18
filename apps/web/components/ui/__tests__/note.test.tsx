import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { TriangleAlert } from 'lucide-react';

import { DashedNotice, Note } from '../note';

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

  it('renders the compact warning shell used by docs and composer notes', () => {
    render(<Note size="compact" message="Nota compacta." testId="note" className="mt-5" />);
    const note = screen.getByTestId('note');
    expect(note.className).toContain('rounded-xl');
    expect(note.className).toContain('border-warning/30');
    expect(note.className).toContain('p-3');
    expect(note.className).toContain('text-xs');
    expect(note.className).toContain('mt-5');
    expect(screen.getByText('Nota compacta.')).toBeTruthy();
  });

  it('renders a compact note with a leading icon', () => {
    const { container } = render(
      <Note size="compact" icon={TriangleAlert} message="Quase duplicado." testId="note" className="mt-4" />,
    );
    expect(screen.getByTestId('note').className).toContain('flex');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('Quase duplicado.')).toBeTruthy();
  });

  it('keeps the dismiss button anchored on a compact note', () => {
    const onDismiss = vi.fn();
    render(<Note size="compact" message="Fecha-me." testId="note" onDismiss={onDismiss} dismissLabel="Fechar" />);
    expect(screen.getByTestId('note').className).toContain('relative');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('renders children in the dashed notice shell with layout classes', () => {
    render(
      <DashedNotice className="mt-2">
        <p role="alert">Sem contas ligadas.</p>
      </DashedNotice>,
    );
    const notice = screen.getByText('Sem contas ligadas.').parentElement;
    expect(notice?.className).toContain('mt-2');
    expect(notice?.className).toContain('rounded-xl');
    expect(notice?.className).toContain('border-dashed');
    expect(notice?.className).toContain('bg-surface');
    expect(notice?.className).toContain('px-3');
    expect(notice?.className).toContain('py-2.5');
    expect(screen.getByRole('alert').textContent).toContain('Sem contas ligadas.');
  });
});
