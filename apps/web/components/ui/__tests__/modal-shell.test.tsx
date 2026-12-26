import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ModalShell } from '@/components/ui/modal-shell';

afterEach(() => {
  document.body.style.overflow = '';
});

function renderShell(overrides: Partial<React.ComponentProps<typeof ModalShell>> = {}) {
  const props: React.ComponentProps<typeof ModalShell> = {
    'aria-labelledby': 'shell-title',
    children: (
      <>
        <h2 id="shell-title">Shell title</h2>
        <button type="button">First</button>
        <input aria-label="Name" />
        <button type="button">Last</button>
      </>
    ),
    ...overrides,
  };
  const result = render(<ModalShell {...props} />);
  return { props, ...result };
}

describe('ModalShell', () => {
  it('renders a modal dialog labelled by its title with the canonical shell classes', () => {
    renderShell({ className: 'max-w-lg', 'data-testid': 'shell' });
    const dialog = screen.getByRole('dialog', { name: 'Shell title' });
    expect(dialog).toBe(screen.getByTestId('shell'));
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.className).toContain('w-full');
    expect(dialog.className).toContain('rounded-2xl');
    expect(dialog.className).toContain('bg-card');
    expect(dialog.className).toContain('p-6');
    expect(dialog.className).toContain('shadow-xl');
    expect(dialog.className).toContain('max-w-lg');
    expect(dialog.parentElement?.className).toBe(
      'animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 p-4 backdrop-blur-sm',
    );
  });

  it('supports the alertdialog role and a description', () => {
    renderShell({
      role: 'alertdialog',
      'aria-describedby': 'shell-desc',
      children: (
        <>
          <h2 id="shell-title">Careful</h2>
          <p id="shell-desc">This cannot be undone.</p>
          <button type="button">OK</button>
        </>
      ),
    });
    const dialog = screen.getByRole('alertdialog', { name: 'Careful' });
    expect(dialog).toHaveAttribute('aria-describedby', 'shell-desc');
  });

  it('focuses the panel on open, locks body scroll, and restores both on unmount', () => {
    document.body.style.overflow = 'auto';
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open</button>
          {open ? (
            <ModalShell aria-labelledby="shell-title">
              <h2 id="shell-title">Shell title</h2>
              <button type="button" onClick={() => setOpen(false)}>Close</button>
            </ModalShell>
          ) : null}
        </>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Shell title' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('auto');
  });

  it('keeps body scroll locked until the last nested shell unmounts', () => {
    const inner = (
      <ModalShell aria-labelledby="inner-title">
        <h2 id="inner-title">Inner</h2>
        <button type="button">Inner action</button>
      </ModalShell>
    );
    const outer = (
      <ModalShell aria-labelledby="outer-title">
        <h2 id="outer-title">Outer</h2>
        <button type="button">Outer action</button>
      </ModalShell>
    );
    const { rerender, unmount } = render(
      <>
        {outer}
        {inner}
      </>,
    );
    expect(document.body.style.overflow).toBe('hidden');
    rerender(<>{outer}</>);
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('closes on Escape only when an escape handler is given', () => {
    const onEscapeClose = vi.fn();
    const { unmount } = renderShell({ onEscapeClose });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onEscapeClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEscapeClose).toHaveBeenCalledTimes(1);
    unmount();

    renderShell();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Shell title' })).toBeInTheDocument();
  });

  it('closes on backdrop mousedown only when the backdrop itself is pressed', () => {
    const onBackdropClose = vi.fn();
    renderShell({ onBackdropClose });
    const dialog = screen.getByRole('dialog', { name: 'Shell title' });
    fireEvent.mouseDown(screen.getByRole('button', { name: 'First' }));
    fireEvent.mouseDown(dialog);
    expect(onBackdropClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog.parentElement as HTMLElement);
    expect(onBackdropClose).toHaveBeenCalledTimes(1);
  });

  it('does not close on backdrop mousedown without a backdrop handler', () => {
    renderShell();
    const dialog = screen.getByRole('dialog', { name: 'Shell title' });
    fireEvent.mouseDown(dialog.parentElement as HTMLElement);
    expect(dialog).toBeInTheDocument();
  });

  it('traps Tab at both ends and leaves Tab in the middle alone', () => {
    renderShell();
    const first = screen.getByRole('button', { name: 'First' });
    const middle = screen.getByLabelText('Name');
    const last = screen.getByRole('button', { name: 'Last' });

    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    middle.focus();
    const middleTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    window.dispatchEvent(middleTab);
    expect(middleTab.defaultPrevented).toBe(false);
  });

  it('pulls Tab focus back inside when focus is outside the panel', () => {
    renderShell();
    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });

    (document.activeElement as HTMLElement).blur();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    (document.activeElement as HTMLElement).blur();
    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('prevents Tab when the panel has no focusable elements', () => {
    renderShell({
      children: (
        <>
          <h2 id="shell-title">Shell title</h2>
          <button type="button" disabled>Disabled</button>
        </>
      ),
    });
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Shell title' }));
  });
});
