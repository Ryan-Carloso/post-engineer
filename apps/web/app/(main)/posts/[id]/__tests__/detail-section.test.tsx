import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { DetailSection } from '../detail-section';

describe('DetailSection', () => {
  it('renders a labelled mt-6 section with its content', () => {
    const { container } = render(
      <DetailSection label="Descrição">
        <p>Texto</p>
      </DetailSection>,
    );
    const section = container.querySelector('section');
    expect(section).toHaveAttribute('aria-label', 'Descrição');
    expect(section).toHaveClass('mt-6');
    expect(screen.getByText('Descrição')).toHaveClass('uppercase', 'text-xs');
    expect(screen.getByText('Texto')).toBeTruthy();
  });

  it('keeps the h2 label level and renders actions beside it', () => {
    render(
      <DetailSection label="Script" labelAs="h2" actions={<span>Em produção</span>}>
        <p>Hook</p>
      </DetailSection>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Script' })).toBeTruthy();
    expect(screen.getByText('Em produção')).toBeTruthy();
  });

  it('merges a layout className into the section', () => {
    const { container } = render(
      <DetailSection label="Prompt" className="mt-0">
        <p>v2</p>
      </DetailSection>,
    );
    expect(container.querySelector('section')).toHaveClass('mt-0');
    expect(container.querySelector('section')).not.toHaveClass('mt-6');
  });
});
