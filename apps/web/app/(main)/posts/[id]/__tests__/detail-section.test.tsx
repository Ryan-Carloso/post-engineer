import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { DetailSection } from '../detail-section';

describe('DetailSection', () => {
  it('renders a labelled section with an h2 title and its content', () => {
    const { container } = render(
      <DetailSection label="Descrição">
        <p>Texto</p>
      </DetailSection>,
    );
    const section = container.querySelector('section');
    expect(section).toHaveAttribute('aria-label', 'Descrição');
    expect(screen.getByRole('heading', { level: 2, name: 'Descrição' })).toBeInTheDocument();
    expect(screen.getByText('Texto')).toBeTruthy();
  });

  it('merges a layout className into the section', () => {
    const { container } = render(
      <DetailSection label="Prompt" className="mt-4">
        <p>v2</p>
      </DetailSection>,
    );
    expect(container.querySelector('section')).toHaveClass('mt-4');
  });
});
