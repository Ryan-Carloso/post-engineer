import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { disableMotion, enableMotion } from '@/test/enable-motion';
import { removedItem, useDeleteCollapse } from '../use-delete-collapse';

const identity = (item: string): string => item;

function List({ items }: { items: string[] }): React.ReactElement {
  const { rows, listRef } = useDeleteCollapse<string, HTMLUListElement>(items, identity);
  return (
    <ul ref={listRef}>
      {rows.map(({ item, leaving }) => <li key={item} data-leaving={leaving}>{item}</li>)}
    </ul>
  );
}

const shown = (): (string | null)[] => screen.getAllByRole('listitem').map((row) => row.textContent);

afterEach(disableMotion);

describe('removedItem', () => {
  it('finds the one item that left', () => {
    expect(removedItem(['a', 'b', 'c'], ['a', 'c'], identity)).toEqual({ item: 'b', index: 1 });
  });

  it('ignores a list that was replaced, grew or lost several items', () => {
    expect(removedItem(['a', 'b'], ['c'], identity)).toBeNull();
    expect(removedItem(['a'], ['a', 'b'], identity)).toBeNull();
    expect(removedItem(['a', 'b', 'c'], ['a'], identity)).toBeNull();
  });
});

describe('useDeleteCollapse', () => {
  it('keeps the deleted row until it has faded, then closes the gap', () => {
    const { animations } = enableMotion();
    const { rerender } = render(<List items={['a', 'b', 'c']} />);
    rerender(<List items={['a', 'c']} />);
    expect(shown()).toEqual(['a', 'b', 'c']);
    expect(screen.getByText('b')).toHaveAttribute('data-leaving', 'true');
    act(() => animations[0]?.onfinish?.());
    expect(shown()).toEqual(['a', 'c']);
  });

  it('drops the row at once without motion', () => {
    const { rerender } = render(<List items={['a', 'b']} />);
    rerender(<List items={['a']} />);
    expect(shown()).toEqual(['a']);
  });
});
