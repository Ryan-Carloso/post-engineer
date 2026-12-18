import '@testing-library/jest-dom/vitest';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { Card } from '../card';

describe('Card', () => {
  it('renders the canonical section shell by default', () => {
    render(<Card>Conteúdo</Card>);
    const card = screen.getByText('Conteúdo');
    expect(card.tagName).toBe('DIV');
    expect(card).toHaveClass(
      'rounded-2xl',
      'border',
      'border-line',
      'bg-card',
      'text-card-foreground',
      'shadow-sm',
      'p-5',
      'sm:p-6',
    );
  });

  it('maps padding variants to the unified scale', () => {
    render(
      <>
        <Card padding="none">Sem padding</Card>
        <Card padding="sm">Compacto</Card>
        <Card padding="lg">Painel</Card>
      </>,
    );
    expect(screen.getByText('Sem padding')).not.toHaveClass('p-5');
    expect(screen.getByText('Compacto')).toHaveClass('p-4');
    expect(screen.getByText('Painel')).toHaveClass('p-4', 'lg:p-6');
  });

  it('clipped variant clips overflow with the flat shadow', () => {
    render(
      <Card variant="clipped" padding="none">
        Tabela
      </Card>,
    );
    const card = screen.getByText('Tabela');
    expect(card).toHaveClass('overflow-hidden', 'shadow-[0_1px_2px_rgba(16,23,40,0.02)]');
    expect(card).not.toHaveClass('shadow-sm');
  });

  it('renders the requested element and passes attributes, handlers and ref through', () => {
    const onClick = vi.fn();
    const ref = createRef<HTMLElement>();
    render(
      <Card
        as="section"
        ref={ref}
        data-testid="section-card"
        aria-label="Secção"
        className="mt-4 space-y-5"
        onClick={onClick}
      >
        Corpo
      </Card>,
    );
    const card = screen.getByTestId('section-card');
    expect(card.tagName).toBe('SECTION');
    expect(card).toHaveAttribute('aria-label', 'Secção');
    expect(card).toHaveClass('mt-4', 'space-y-5', 'rounded-2xl');
    expect(ref.current).toBe(card);
    fireEvent.click(card);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
