import '@testing-library/jest-dom/vitest';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DocumentTitle } from '../document-title';

describe('components/ui/document-title — localized browser title', () => {
  it('sets document.title to the given title', () => {
    render(<DocumentTitle title="Help — Post Engineer" />);
    expect(document.title).toBe('Help — Post Engineer');
  });

  it('updates document.title when the title changes with the locale', () => {
    const { rerender } = render(<DocumentTitle title="Ajuda — Post Engineer" />);
    expect(document.title).toBe('Ajuda — Post Engineer');
    rerender(<DocumentTitle title="Help — Post Engineer" />);
    expect(document.title).toBe('Help — Post Engineer');
  });
});
