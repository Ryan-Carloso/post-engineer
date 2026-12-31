import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { Badge } from '../badge';

describe('Badge', () => {
  it('renders one canonical pill size as a span', () => {
    render(<Badge>Ativo</Badge>);
    const badge = screen.getByText('Ativo');
    expect(badge.tagName).toBe('SPAN');
    expect(badge).toHaveClass('inline-flex', 'items-center', 'rounded-full', 'px-2.5', 'py-0.5', 'text-xs', 'font-semibold');
  });

  it('maps tone variants to their soft colors', () => {
    render(
      <>
        <Badge variant="success">Conectado</Badge>
        <Badge variant="warning">Atenção</Badge>
        <Badge variant="danger">Erro</Badge>
        <Badge variant="brand">404</Badge>
        <Badge variant="info">Agendado</Badge>
        <Badge variant="accent">Decisão</Badge>
        <Badge variant="muted">Nota</Badge>
        <Badge variant="dark">Gate</Badge>
      </>,
    );
    expect(screen.getByText('Conectado')).toHaveClass('bg-success-soft', 'text-success');
    expect(screen.getByText('Atenção')).toHaveClass('bg-warning-soft', 'text-warning');
    expect(screen.getByText('Erro')).toHaveClass('bg-destructive-soft', 'text-destructive');
    expect(screen.getByText('404')).toHaveClass('bg-brand-soft', 'text-brand');
    expect(screen.getByText('Agendado')).toHaveClass('bg-info-soft', 'text-primary');
    expect(screen.getByText('Decisão')).toHaveClass('bg-accent/10', 'text-accent');
    expect(screen.getByText('Nota')).toHaveClass('bg-sunken', 'text-ink-soft');
    expect(screen.getByText('Gate')).toHaveClass('bg-code/80', 'text-code-foreground');
  });

  it('fills the destructive variant with the solid red and its hover', () => {
    render(<Badge variant="destructive">Apagar</Badge>);
    expect(screen.getByText('Apagar')).toHaveClass('bg-destructive-solid', 'text-destructive-foreground', 'hover:bg-destructive-hover');
  });

  it('keeps data attributes and merges a layout className', () => {
    render(
      <Badge variant="success" data-testid="status-badge" title="Hint" className="mt-1.5 shrink-0 gap-1">
        Pronto
      </Badge>,
    );
    const badge = screen.getByTestId('status-badge');
    expect(badge).toHaveAttribute('title', 'Hint');
    expect(badge).toHaveClass('mt-1.5', 'shrink-0', 'gap-1', 'bg-success-soft');
  });
});
