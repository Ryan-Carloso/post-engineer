import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { useStoredChoice } from '../use-stored-choice';

type Mode = 'chart' | 'list';

function Picker({ read, write }: { read: () => Mode; write: (value: Mode) => void }): React.ReactElement {
  const [mode, setMode, showMode] = useStoredChoice<Mode>(read, write, 'chart');
  return (
    <>
      <button type="button" data-mode={mode} onClick={() => setMode(mode === 'chart' ? 'list' : 'chart')}>
        {mode}
      </button>
      <button type="button" onClick={() => showMode('list')}>
        peek
      </button>
    </>
  );
}

const modeButton = (): HTMLElement => screen.getByRole('button', { name: /chart|list/ });

describe('useStoredChoice', () => {
  it('renders the server value on the server without reading storage', () => {
    const read = vi.fn((): Mode => 'list');
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Picker read={read} write={vi.fn()} />);

    expect(container.querySelector('button')?.dataset.mode).toBe('chart');
    expect(read).not.toHaveBeenCalled();
  });

  it('shows the stored value on a client render', () => {
    render(<Picker read={() => 'list'} write={vi.fn()} />);
    expect(modeButton().dataset.mode).toBe('list');
  });

  it('shows and persists a new choice', () => {
    const write = vi.fn();
    render(<Picker read={() => 'chart'} write={write} />);

    act(() => modeButton().click());

    expect(modeButton().dataset.mode).toBe('list');
    expect(write).toHaveBeenCalledWith('list');
  });

  it('shows a value without persisting it', () => {
    const write = vi.fn();
    render(<Picker read={() => 'chart'} write={write} />);

    act(() => screen.getByRole('button', { name: 'peek' }).click());

    expect(modeButton().dataset.mode).toBe('list');
    expect(write).not.toHaveBeenCalled();
  });
});
