import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { Button } from '../button';

describe('Button', () => {
  it('fills the destructive variant with the solid red and its hover', () => {
    render(<Button variant="destructive">Apagar</Button>);
    expect(screen.getByRole('button', { name: 'Apagar' })).toHaveClass(
      'bg-destructive-solid',
      'text-destructive-foreground',
      'hover:bg-destructive-hover',
    );
  });

  it('keeps the default variant on the brand coral', () => {
    render(<Button>Agendar</Button>);
    expect(screen.getByRole('button', { name: 'Agendar' })).toHaveClass('bg-brand', 'hover:bg-brand-hover');
  });
});
