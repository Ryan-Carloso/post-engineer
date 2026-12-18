import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { FieldHint, FieldLabel } from '../form-field';

describe('FieldLabel', () => {
  it('renders one canonical label style linked to its field', () => {
    render(
      <>
        <FieldLabel htmlFor="composer-title">Título</FieldLabel>
        <input id="composer-title" />
      </>,
    );
    const label = screen.getByText('Título');
    expect(label.tagName).toBe('LABEL');
    expect(label).toHaveAttribute('for', 'composer-title');
    expect(label).toHaveClass('block', 'text-xs', 'font-medium', 'text-ink-soft');
    expect(screen.getByLabelText('Título')).toBeInTheDocument();
  });

  it('wraps its field and merges a layout className', () => {
    render(
      <FieldLabel className="mt-5 sm:col-span-2">
        Nome
        <input />
      </FieldLabel>,
    );
    const label = screen.getByText('Nome');
    expect(label).toHaveClass('mt-5', 'sm:col-span-2', 'text-xs', 'font-medium', 'text-ink-soft');
    expect(screen.getByLabelText('Nome')).toBeInTheDocument();
  });
});

describe('FieldHint', () => {
  it('renders one canonical hint style and keeps its id', () => {
    render(<FieldHint id="name-hint">Use o nome exato</FieldHint>);
    const hint = screen.getByText('Use o nome exato');
    expect(hint.tagName).toBe('P');
    expect(hint).toHaveAttribute('id', 'name-hint');
    expect(hint).toHaveClass('mt-1', 'text-[11px]', 'text-muted-text');
  });

  it('merges a layout className', () => {
    render(<FieldHint className="mt-0">Dica</FieldHint>);
    expect(screen.getByText('Dica')).toHaveClass('mt-0', 'text-[11px]', 'text-muted-text');
    expect(screen.getByText('Dica')).not.toHaveClass('mt-1');
  });
});
