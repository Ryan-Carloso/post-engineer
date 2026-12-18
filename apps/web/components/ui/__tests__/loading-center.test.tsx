import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { LoadingCenter } from '../loading-center';

describe('LoadingCenter', () => {
  it('renders the centered spinner in the canonical shell', () => {
    const { container } = render(<LoadingCenter />);
    const shell = container.firstElementChild;
    expect(shell).toHaveClass('flex', 'items-center', 'justify-center', 'py-20', 'text-muted-text');
    expect(shell?.querySelector('svg')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('renders a labelled status when a label is given', () => {
    render(<LoadingCenter label="A carregar gráficos" />);
    const status = screen.getByRole('status', { name: 'A carregar gráficos' });
    expect(status).toHaveTextContent('A carregar gráficos');
  });

  it('accepts layout classes', () => {
    const { container } = render(<LoadingCenter className="py-6" />);
    expect(container.firstElementChild).toHaveClass('py-6');
    expect(container.firstElementChild).not.toHaveClass('py-20');
  });
});
