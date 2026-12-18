import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SectionLabel } from '../section-label';

const LABEL_CLASSES = ['text-xs', 'font-semibold', 'tracking-wide', 'text-muted-foreground', 'uppercase'];

describe('SectionLabel', () => {
  it('renders one canonical label style as a paragraph by default', () => {
    render(<SectionLabel>Descrição</SectionLabel>);
    const label = screen.getByText('Descrição');
    expect(label.tagName).toBe('P');
    expect(label).toHaveClass(...LABEL_CLASSES);
  });

  it('keeps heading levels for h2 and h3 labels', () => {
    render(
      <>
        <SectionLabel as="h2">Métricas</SectionLabel>
        <SectionLabel as="h3">Hook</SectionLabel>
      </>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Métricas' })).toHaveClass(...LABEL_CLASSES);
    expect(screen.getByRole('heading', { level: 3, name: 'Hook' })).toHaveClass(...LABEL_CLASSES);
  });

  it('renders span and legend labels for form sections', () => {
    render(
      <>
        <SectionLabel as="span">Título</SectionLabel>
        <fieldset>
          <SectionLabel as="legend">Visibilidade</SectionLabel>
        </fieldset>
      </>,
    );
    expect(screen.getByText('Título').tagName).toBe('SPAN');
    expect(screen.getByText('Visibilidade').tagName).toBe('LEGEND');
    expect(screen.getByText('Visibilidade')).toHaveClass(...LABEL_CLASSES);
  });

  it('merges a layout className for the interactive summary label', () => {
    const { container } = render(
      <details>
        <SectionLabel as="summary" className="cursor-pointer">Técnico</SectionLabel>
      </details>,
    );
    expect(container.querySelector('summary')).toHaveClass('cursor-pointer', ...LABEL_CLASSES);
  });
});
