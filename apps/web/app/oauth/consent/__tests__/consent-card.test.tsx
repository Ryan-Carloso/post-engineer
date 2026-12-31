import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { OAuthConsentCard } from '../consent-card';

describe('OAuthConsentCard', () => {
  it('shows the account email, requested scopes and approve/deny actions', () => {
    const { container } = render(
      <OAuthConsentCard
        token="request-token"
        displayName="Meu Agente"
        email="owner@example.com"
        scopes={['mcp:tools', 'offline_access']}
        destination={{ host: 'agent.example.com', isLocal: false }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Conectar Meu Agente?' })).toBeInTheDocument();
    expect(screen.getByText('owner@example.com')).toBeInTheDocument();
    expect(screen.getByText('mcp:tools')).toBeInTheDocument();
    expect(screen.getByText('offline_access')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum escopo solicitado')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Autorizar acesso' })).toHaveAttribute('value', 'approve');
    expect(screen.getByRole('button', { name: 'Negar' })).toHaveAttribute('value', 'deny');
    const hidden = container.querySelector('input[name="request"]');
    expect(hidden).toHaveAttribute('type', 'hidden');
    expect(hidden).toHaveAttribute('value', 'request-token');
    expect(container.querySelector('form')).toHaveAttribute('action', '/oauth/approve');
    expect(container.querySelector('form')).toHaveAttribute('method', 'POST');
  });

  it('falls back to an unknown account label and an empty-scope note', () => {
    const { container } = render(
      <OAuthConsentCard
        token="request-token"
        displayName="Meu Agente"
        email={undefined}
        scopes={[]}
        destination={{ host: 'localhost:9876', isLocal: true }}
      />,
    );
    expect(screen.getByText('conta desconhecida')).toBeInTheDocument();
    expect(screen.getByText('Nenhum escopo solicitado')).toBeInTheDocument();
    expect(container.querySelector('ul')).toBeNull();
  });
});
