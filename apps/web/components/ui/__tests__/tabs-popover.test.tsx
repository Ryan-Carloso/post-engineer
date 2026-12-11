import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { Tabs, TabsList, TabsTrigger } from '../tabs';

describe('Tabs', () => {

  it('activates a trigger on click and ignores a disabled one', () => {
    const onValueChange = vi.fn();
    render(
      <Tabs defaultValue="a" onValueChange={onValueChange}>
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b">B</TabsTrigger>
          <TabsTrigger value="c" disabled>C</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'B' }));
    fireEvent.click(screen.getByRole('tab', { name: 'B' }));
    expect(onValueChange).toHaveBeenCalledWith('b');
    expect(screen.getByRole('tab', { name: 'B' })).toHaveAttribute('data-state', 'active');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'C' }));
    fireEvent.click(screen.getByRole('tab', { name: 'C' }));
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });
});

