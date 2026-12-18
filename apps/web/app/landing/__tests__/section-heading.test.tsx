import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { LandingEyebrow, LandingSectionHeading } from '../section-heading';

describe('LandingSectionHeading', () => {
  it('renders the eyebrow pill, centered title and description', () => {
    render(
      <LandingSectionHeading
        eyebrow="Comparação"
        title="Porquê o Post Engineer"
        description="Sem taxas escondidas."
      />,
    );
    expect(screen.getByText('Comparação')).toHaveClass(
      'rounded-full',
      'bg-brand-soft',
      'px-4',
      'py-1.5',
      'text-xs',
      'font-semibold',
      'tracking-wide',
      'text-destructive',
      'uppercase',
    );
    const heading = screen.getByRole('heading', { level: 2, name: 'Porquê o Post Engineer' });
    expect(heading).toHaveClass('text-3xl', 'font-extrabold', 'tracking-tight', 'text-ink', 'sm:text-4xl');
    expect(heading.parentElement).toHaveClass('text-center');
    expect(screen.getByText('Sem taxas escondidas.')).toHaveClass('max-w-xl', 'text-muted-text');
  });

  it('renders a title-only heading without eyebrow or description', () => {
    render(<LandingSectionHeading title="Perguntas frequentes" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Perguntas frequentes' })).toBeTruthy();
    expect(screen.queryByText('Comparação')).toBeNull();
  });

  it('renders the standalone eyebrow pill', () => {
    render(<LandingEyebrow>Beta aberto</LandingEyebrow>);
    expect(screen.getByText('Beta aberto')).toHaveClass('rounded-full', 'bg-brand-soft', 'uppercase');
  });
});
