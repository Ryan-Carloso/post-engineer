import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { DetailDisclosure } from '../detail-page';

function row(open: boolean): React.JSX.Element {
  return <DetailDisclosure label="Accounts" testId="row" open={open}>content</DetailDisclosure>;
}

describe('DetailDisclosure', () => {
  it('starts closed unless asked', () => {
    render(<DetailDisclosure label="Accounts" testId="row">content</DetailDisclosure>);
    expect(screen.getByTestId('row')).not.toHaveAttribute('open');
  });

  it('opens when something needs attention and stays open once that is solved', () => {
    const { rerender } = render(row(false));
    expect(screen.getByTestId('row')).not.toHaveAttribute('open');
    rerender(row(true));
    expect(screen.getByTestId('row')).toHaveAttribute('open');
    rerender(row(false));
    expect(screen.getByTestId('row')).toHaveAttribute('open');
  });

  it('keeps what the reader opened or closed by hand when the page renders again', () => {
    const { rerender } = render(row(false));
    const details = screen.getByTestId<HTMLDetailsElement>('row');
    details.open = true;
    rerender(row(false));
    expect(details.open).toBe(true);
    rerender(row(true));
    details.open = false;
    rerender(row(true));
    expect(details.open).toBe(false);
  });
});
