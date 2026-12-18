import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SectionCaption, SectionHeader } from '../section-header';

describe('SectionHeader', () => {
  it('renders the sm size with title and description by default', () => {
    render(<SectionHeader title="Memória" description="Notas guardadas." />);
    expect(screen.getByRole('heading', { level: 2, name: 'Memória' })).toHaveClass(
      'text-sm',
      'font-semibold',
      'text-ink',
    );
    expect(screen.getByText('Notas guardadas.')).toHaveClass('mt-1', 'text-xs', 'leading-5', 'text-muted-text');
  });

  it('renders the card size with actions beside the title', () => {
    render(
      <SectionHeader
        size="card"
        title="Ao longo do tempo"
        description="Últimos 28 dias."
        actions={<button type="button">Vistas</button>}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Ao longo do tempo' })).toHaveClass(
      'text-base',
      'font-semibold',
      'tracking-[-0.02em]',
      'text-ink',
    );
    expect(screen.getByText('Últimos 28 dias.')).toHaveClass('mt-1', 'text-xs', 'text-muted-text');
    expect(screen.getByRole('button', { name: 'Vistas' })).toBeTruthy();
  });

  it('renders the lg size with a title id and extra lines as children', () => {
    render(
      <SectionHeader size="lg" title="Passo 1" titleId="hub-step-1" description="Liga a conta." className="min-w-0 pt-0.5">
        <p>Consentimento</p>
      </SectionHeader>,
    );
    const heading = screen.getByRole('heading', { level: 2, name: 'Passo 1' });
    expect(heading).toHaveAttribute('id', 'hub-step-1');
    expect(heading).toHaveClass('text-lg', 'font-bold', 'tracking-tight', 'text-ink');
    expect(screen.getByText('Liga a conta.')).toHaveClass('mt-1', 'text-sm', 'leading-relaxed', 'text-ink-soft');
    expect(screen.getByText('Consentimento')).toBeTruthy();
  });

  it('renders the title as a form label when asked', () => {
    render(
      <>
        <SectionHeader title="Rótulo de IA" titleAs="label" htmlFor="persona-ai-label" description="Aparece no perfil." />
        <input id="persona-ai-label" type="checkbox" />
      </>,
    );
    expect(screen.getByLabelText('Rótulo de IA')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Rótulo de IA' })).toBeNull();
  });

  it('omits the description when none is given', () => {
    const { container } = render(<SectionHeader size="lg" title="Porquê MCP" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Porquê MCP' })).toBeTruthy();
    expect(container.querySelector('p')).toBeNull();
  });
});

describe('SectionCaption', () => {
  it('renders the canonical caption style and passes test ids through', () => {
    render(<SectionCaption data-testid="caption">Mostra os primeiros 500.</SectionCaption>);
    expect(screen.getByTestId('caption')).toHaveClass('mt-1', 'text-xs', 'text-muted-text');
    expect(screen.getByTestId('caption').tagName).toBe('P');
  });
});
