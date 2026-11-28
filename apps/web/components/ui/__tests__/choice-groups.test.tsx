import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CheckboxTileGroup } from '../checkbox';
import { RadioCardGroup } from '../radio-group';

const MODES = [
  { value: 'fast', label: 'Fast', hint: 'Goes now', testId: 'mode-fast' },
  { value: 'slow', label: 'Slow', testId: 'mode-slow' },
] as const;

const PEOPLE = [
  { value: 'a', label: 'Ana', testId: 'person-a' },
  { value: 'b', label: 'Bia', testId: 'person-b' },
];

describe('RadioCardGroup', () => {
  it('renders each option as a radio card with its label and optional hint', () => {
    render(<RadioCardGroup name="mode" value="fast" options={MODES} onValueChange={vi.fn()} />);
    const fast = screen.getByTestId('mode-fast');
    expect(fast).toHaveAttribute('role', 'radio');
    expect(fast).toBeChecked();
    expect(fast).toHaveTextContent('Fast');
    expect(fast).toHaveTextContent('Goes now');
    expect(fast.className).toContain('data-checked:border-ink');
    expect(screen.getByTestId('mode-slow')).not.toBeChecked();
  });

  it('reports the clicked option value', async () => {
    const onValueChange = vi.fn();
    render(<RadioCardGroup name="mode" value="fast" options={MODES} onValueChange={onValueChange} />);
    await userEvent.setup().click(screen.getByTestId('mode-slow'));
    expect(onValueChange).toHaveBeenCalledWith('slow');
  });

  it('ignores clicks while disabled', async () => {
    const onValueChange = vi.fn();
    render(<RadioCardGroup name="mode" value="fast" options={MODES} onValueChange={onValueChange} disabled />);
    await userEvent.setup().click(screen.getByTestId('mode-slow'));
    expect(onValueChange).not.toHaveBeenCalled();
  });
});

describe('CheckboxTileGroup', () => {
  it('marks the checked values and reports a newly added one', async () => {
    const onValueChange = vi.fn();
    render(<CheckboxTileGroup name="people" value={['a']} options={PEOPLE} onValueChange={onValueChange} />);
    expect(screen.getByTestId('person-a')).toBeChecked();
    expect(screen.getByTestId('person-b')).not.toBeChecked();
    await userEvent.setup().click(screen.getByTestId('person-b'));
    expect(onValueChange).toHaveBeenCalledWith(['a', 'b']);
  });

  it('reports the list without a value when it is unchecked', async () => {
    const onValueChange = vi.fn();
    render(<CheckboxTileGroup name="people" value={['a', 'b']} options={PEOPLE} onValueChange={onValueChange} />);
    await userEvent.setup().click(screen.getByTestId('person-a'));
    expect(onValueChange).toHaveBeenCalledWith(['b']);
  });

  it('renders an option icon inside its tile', () => {
    render(
      <CheckboxTileGroup
        name="people"
        value={[]}
        options={[{ ...PEOPLE[0], icon: <span data-testid="ana-icon" /> }]}
        onValueChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId('person-a')).toContainElement(screen.getByTestId('ana-icon'));
  });

  it('passes the group test id to the group container', () => {
    render(
      <CheckboxTileGroup
        name="people"
        value={[]}
        options={PEOPLE}
        onValueChange={vi.fn()}
        data-testid="people-list"
      />,
    );
    expect(screen.getByTestId('people-list')).toContainElement(screen.getByTestId('person-a'));
  });
});
