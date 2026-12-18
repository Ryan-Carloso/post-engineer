import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Inbox } from 'lucide-react';

import { EmptyState } from '../empty-state';

describe('EmptyState', () => {
  it('renders icon, title, description and action in the canonical shell', () => {
    render(
      <EmptyState
        icon={Inbox}
        title="Nada aqui"
        description="Ainda não há itens."
        action={<button type="button">Criar</button>}
      />,
    );
    const shell = screen.getByText('Nada aqui').closest('[data-empty-state]');
    expect(shell).toHaveClass('rounded-xl', 'border-dashed', 'bg-card', 'px-6', 'py-10', 'text-center');
    expect(screen.getByText('Ainda não há itens.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Criar' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renders a message-only error state as an alert', () => {
    render(<EmptyState tone="error" description="Não foi possível carregar." />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível carregar.');
    expect(alert).toHaveAttribute('data-empty-state');
  });

  it('renders the title as a heading at the requested level', () => {
    render(<EmptyState titleAs="h1" title="Erro ao carregar" description="Tenta outra vez." />);
    expect(screen.getByRole('heading', { level: 1, name: 'Erro ao carregar' })).toBeTruthy();
  });

  it('renders without an icon and forwards test id and data attributes', () => {
    render(
      <EmptyState
        testId="api-keys-empty-state"
        data-calendar-load-error-empty
        title="Sem chaves"
        description="Cria a primeira chave."
      />,
    );
    const shell = screen.getByTestId('api-keys-empty-state');
    expect(shell).toHaveAttribute('data-calendar-load-error-empty');
    expect(shell.querySelector('svg')).toBeNull();
  });

  it('renders the compact padding', () => {
    render(<EmptyState compact title="Vazio" description="Sem itens." />);
    expect(screen.getByText('Vazio').closest('[data-empty-state]')).toHaveClass('px-4', 'py-6');
  });
});
