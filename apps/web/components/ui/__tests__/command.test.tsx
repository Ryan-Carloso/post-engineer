import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../command';

window.HTMLElement.prototype.scrollIntoView = vi.fn();

function renderCommand(onSelect: (value: string) => void = vi.fn()): void {
  render(
    <Command>
      <CommandInput placeholder="Search networks" />
      <CommandList>
        <CommandEmpty>No results</CommandEmpty>
        <CommandGroup heading="Networks">
          <CommandItem value="Alpha" onSelect={() => onSelect('Alpha')}>Alpha</CommandItem>
          <CommandItem value="Beta" onSelect={() => onSelect('Beta')}>Beta</CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>,
  );
}

describe('Command', () => {





  it('filters the items as you type and shows the empty state', () => {
    renderCommand();
    fireEvent.change(screen.getByPlaceholderText('Search networks'), { target: { value: 'zzz' } });
    expect(screen.queryByRole('option', { name: 'Alpha' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Beta' })).toBeNull();
    expect(screen.getByText('No results')).toBeInTheDocument();
  });

  it('calls onSelect when an item is clicked', () => {
    const onSelect = vi.fn();
    renderCommand(onSelect);
    fireEvent.click(screen.getByRole('option', { name: 'Beta' }));
    expect(onSelect).toHaveBeenCalledWith('Beta');
  });
});
