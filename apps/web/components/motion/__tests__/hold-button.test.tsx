import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_MS, HoldButton } from '../hold-button';

const onHold = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  onHold.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(disabled = false): HTMLElement {
  render(<HoldButton onHold={onHold} confirmMessage="Sure?" disabled={disabled}>Delete</HoldButton>);
  return screen.getByRole('button', { name: 'Delete' });
}

const wait = (ms: number): void => act(() => { vi.advanceTimersByTime(ms); });

describe('HoldButton', () => {
  it('acts once after the full hold', () => {
    const button = setup();
    fireEvent.pointerDown(button, { button: 0 });
    expect(button).toHaveAttribute('data-holding', 'true');
    wait(HOLD_MS - 1);
    expect(onHold).not.toHaveBeenCalled();
    wait(1);
    expect(onHold).toHaveBeenCalledOnce();
    expect(button).toHaveAttribute('data-holding', 'false');
  });

  it.each([
    ['released', fireEvent.pointerUp],
    ['left', fireEvent.pointerLeave],
    ['blurred', fireEvent.blur],
  ])('does nothing when it is %s early', (_name, release) => {
    const button = setup();
    fireEvent.pointerDown(button, { button: 0 });
    wait(HOLD_MS / 2);
    release(button);
    wait(HOLD_MS);
    expect(onHold).not.toHaveBeenCalled();
  });

  it('works with the keyboard held down', () => {
    const button = setup();
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: 'Enter' });
    wait(HOLD_MS);
    expect(onHold).toHaveBeenCalledOnce();
  });

  it('asks before acting when assistive technology clicks it', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const button = setup();
    fireEvent.click(button, { detail: 0 });
    expect(onHold).not.toHaveBeenCalled();
    fireEvent.click(button, { detail: 0 });
    expect(confirm).toHaveBeenCalledWith('Sure?');
    expect(onHold).toHaveBeenCalledOnce();
  });

  it('ignores a plain mouse click and the secondary button', () => {
    const button = setup();
    fireEvent.click(button, { detail: 1 });
    fireEvent.pointerDown(button, { button: 2 });
    wait(HOLD_MS);
    expect(onHold).not.toHaveBeenCalled();
  });

  it('never starts while disabled', () => {
    fireEvent.pointerDown(setup(true), { button: 0 });
    wait(HOLD_MS);
    expect(onHold).not.toHaveBeenCalled();
  });
});
