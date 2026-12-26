import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { PageHeader } from '../page-header';

describe('PageHeader', () => {
  it('renders the title, description and actions', () => {
    const { container } = render(
      <PageHeader title="Posts" description="Tudo agendado." actions={<button type="button">Novo</button>} className="mb-6" />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Posts' })).toBeInTheDocument();
    expect(screen.getByText('Tudo agendado.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Novo' })).toBeInTheDocument();
    expect(container.querySelector('header')).toHaveClass('mb-6', 'flex-wrap', 'justify-between');
  });

  it('renders only the title when nothing else is given', () => {
    const { container } = render(<PageHeader title="Contas" />);
    expect(container.querySelector('header')).toHaveTextContent(/^Contas$/);
    expect(container.querySelector('p')).toBeNull();
  });
});
