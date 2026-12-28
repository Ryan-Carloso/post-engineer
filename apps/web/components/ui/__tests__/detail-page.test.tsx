import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { DetailDisclosure } from '../detail-page';

function row(open: boolean): React.JSX.Element {
  return <DetailDisclosure label="Accounts" testId="row" open={open}>content</DetailDisclosure>;
}

function toggleByHand(open: boolean): void {
  const details = screen.getByTestId<HTMLDetailsElement>('row');
  details.open = open;
  fireEvent(details, new Event('toggle'));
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

  it('keeps a row the reader opened by hand open when the page renders again', () => {
    const { rerender } = render(row(false));
    toggleByHand(true);
    rerender(row(false));
    expect(screen.getByTestId('row')).toHaveAttribute('open');
  });

  it('keeps a row the reader closed by hand closed when the page renders again with open still asked', () => {
    const { rerender } = render(row(true));
    toggleByHand(false);
    rerender(row(true));
    expect(screen.getByTestId('row')).not.toHaveAttribute('open');
  });

  it('opens again when open is asked again after the reader closed it by hand', () => {
    const { rerender } = render(row(true));
    toggleByHand(false);
    rerender(row(false));
    expect(screen.getByTestId('row')).not.toHaveAttribute('open');
    rerender(row(true));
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
