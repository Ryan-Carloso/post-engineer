import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hint } from '../hint';
import { SwipeRow } from '../swipe-row';
import { ToastStack, type ToastItem } from '../toast-stack';

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const TOASTS: ToastItem[] = [
  { id: 1, message: 'First', suggestions: [] },
  { id: 2, message: 'Second', suggestions: ['Try again', 'Reload', 'Third idea'] },
];

describe('ToastStack', () => {
  it('stacks older messages behind the newest and spreads them on hover', () => {
    render(<ToastStack toasts={TOASTS} onDismiss={vi.fn()} />);
    const [older, newest] = screen.getAllByRole('alert');
    expect(older?.style.transform).toBe('translateY(-10px) scale(0.95)');
    expect(newest?.style.transform).toContain('scale(1)');
    const stack = older?.parentElement;
    if (!stack) throw new Error('stack missing');
    fireEvent.pointerEnter(stack);
    expect(stack).toHaveAttribute('data-expanded', 'true');
    expect(older?.style.transform).toBe('translateY(-8px)');
    fireEvent.pointerLeave(stack);
    expect(stack).toHaveAttribute('data-expanded', 'false');
  });

  it('shows two suggestions at most and dismisses by id', () => {
    const onDismiss = vi.fn();
    render(<ToastStack toasts={TOASTS} onDismiss={onDismiss} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'posts.toastDismiss' })[0]);
    expect(onDismiss).toHaveBeenCalledWith(1);
  });
});

describe('SwipeRow', () => {
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = vi.fn();
  });

  function setup(): HTMLElement {
    const { container } = render(<SwipeRow actionsLabel="Actions" actions={<button type="button">Delete</button>}>Row</SwipeRow>);
    const actions = screen.getByRole('button', { name: 'Delete' }).parentElement;
    if (actions) Object.defineProperty(actions, 'offsetWidth', { value: 100 });
    const surface = container.querySelector<HTMLElement>('[data-swipe-surface]');
    if (!surface) throw new Error('surface missing');
    return surface;
  }

  function drag(surface: HTMLElement, to: { x: number; y: number }, pointerType = 'touch'): void {
    fireEvent.pointerDown(surface, { clientX: 200, clientY: 0, pointerType });
    fireEvent.pointerMove(surface, { clientX: 200 + to.x, clientY: to.y, pointerType });
  }

  it('lifts the row while it is dragged and stays open past half way', () => {
    const surface = setup();
    drag(surface, { x: -70, y: 0 });
    expect(surface.closest('[data-grabbed]')).toHaveAttribute('data-grabbed', 'true');
    fireEvent.pointerUp(surface);
    expect(surface.closest('[data-grabbed]')).toHaveAttribute('data-grabbed', 'false');
    expect(surface.style.transform).toBe('translateX(-100px)');
  });

  it('closes again after a short swipe', () => {
    const surface = setup();
    drag(surface, { x: -20, y: 0 });
    fireEvent.pointerUp(surface);
    expect(surface.style.transform).toBe('');
  });

  it('leaves vertical scrolling and the mouse alone', () => {
    const surface = setup();
    drag(surface, { x: -10, y: 60 });
    expect(surface.style.transform).toBe('');
    fireEvent.pointerUp(surface);
    drag(surface, { x: -70, y: 0 }, 'mouse');
    expect(surface.style.transform).toBe('');
  });

  it('opens from a button too', () => {
    const surface = setup();
    fireEvent.click(screen.getByLabelText('Actions'));
    expect(surface.style.transform).toBe('translateX(-100px)');
    fireEvent.click(screen.getByLabelText('Actions'));
    expect(surface.style.transform).toBe('');
  });
});

describe('Hint', () => {
  it('shows its label on hover', async () => {
    render(<Hint label="Delete persona"><button type="button">x</button></Hint>);
    await userEvent.setup().hover(screen.getByRole('button'));
    expect(await screen.findByText('Delete persona')).toBeInTheDocument();
  });
});
