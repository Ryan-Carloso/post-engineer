import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { PageHeader } from '../page-header';

describe('PageHeader', () => {
  it('renders the plain variant with description and actions', () => {
    const { container } = render(
      <PageHeader title="Posts" description="Tudo agendado." actions={<button type="button">Novo</button>} className="mb-6" />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Posts' })).toHaveClass('text-[26px]', 'text-primary');
    expect(screen.getByText('Tudo agendado.')).toHaveClass('text-muted-foreground');
    expect(screen.getByRole('button', { name: 'Novo' })).toBeTruthy();
    expect(container.firstElementChild).toHaveClass('mb-6', 'justify-between');
  });

  it('renders the dark icon variant used by accounts and recipes', () => {
    const { container } = render(
      <PageHeader variant="dark" icon={<svg data-testid="tile-icon" />} title="Contas" description="Ligadas." />,
    );
    expect(container.querySelector('header')).toHaveClass('items-center', 'gap-4', 'py-1');
    expect(screen.getByRole('heading', { level: 1, name: 'Contas' })).toHaveClass('text-2xl', 'tracking-[-0.035em]');
    expect(screen.getByText('Ligadas.')).toHaveClass('text-muted-text', 'lg:text-base');
    expect(screen.getByTestId('tile-icon').parentElement).toHaveClass('size-12', 'rounded-2xl', 'bg-[#17191c]');
  });

  it('renders the dark variant actions raw with wrapping', () => {
    const { container } = render(
      <PageHeader variant="dark" icon={<svg />} title="Contas" actions={<div data-testid="refresh-column" />} />,
    );
    expect(container.querySelector('header')).toHaveClass('flex-wrap');
    expect(screen.getByTestId('refresh-column')).toBeTruthy();
    expect(screen.queryByText('Ligadas.')).toBeNull();
  });

  it('renders the accent icon variant used by persona pages', () => {
    const { container } = render(
      <PageHeader variant="accent" icon={<svg data-testid="tile-icon" />} title="Persona" description="Editar." />,
    );
    expect(container.firstElementChild).toHaveClass('flex', 'items-center', 'gap-3');
    expect(screen.getByRole('heading', { level: 1, name: 'Persona' })).toHaveClass('text-xl', 'font-semibold');
    expect(screen.getByTestId('tile-icon').parentElement).toHaveClass('size-10', 'rounded-xl', 'bg-accent');
  });

  it('renders the simple variant used by the account page', () => {
    const { container } = render(<PageHeader variant="simple" title="Conta" description="Dados." />);
    expect(container.firstElementChild).toHaveClass('mb-6');
    expect(screen.getByRole('heading', { level: 1, name: 'Conta' })).toHaveClass('text-2xl', 'tracking-[-0.02em]');
    expect(screen.getByText('Dados.')).toHaveClass('text-[15px]', 'text-muted-text');
  });
});
