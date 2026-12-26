'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let openShellCount = 0;
let previousBodyOverflow = '';

export interface ModalShellProps {
  role?: 'dialog' | 'alertdialog';
  'aria-labelledby': string;
  'aria-describedby'?: string;
  'data-testid'?: string;
  onEscapeClose?: () => void;
  onBackdropClose?: () => void;
  className?: string;
  children: ReactNode;
}

export function ModalShell({
  role = 'dialog',
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'data-testid': dataTestId,
  onEscapeClose,
  onBackdropClose,
  className,
  children,
}: ModalShellProps): ReactNode {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    if (openShellCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openShellCount += 1;
    panelRef.current?.focus();
    return () => {
      openShellCount -= 1;
      if (openShellCount === 0) {
        document.body.style.overflow = previousBodyOverflow;
      }
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onEscapeClose?.();
        return;
      }
      if (event.key !== 'Tab' || panelRef.current === null) return;
      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!focusables.includes(document.activeElement as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onEscapeClose]);

  return (
    <div
      role="presentation"
      className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onBackdropClose?.();
      }}
    >
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        data-testid={dataTestId}
        tabIndex={-1}
        className={cn('w-full motion-dialog rounded-2xl bg-card p-6 shadow-xl outline-none', className)}
      >
        {children}
      </div>
    </div>
  );
}
