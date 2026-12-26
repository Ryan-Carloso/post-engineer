'use client';

import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const HOLD_MS = 2000;

interface HoldButtonProps {
  onHold: () => void;
  confirmMessage: string;
  disabled?: boolean;
  size?: ComponentProps<typeof Button>['size'];
  className?: string;
  children: ReactNode;
  'data-testid'?: string;
}

export function HoldButton({
  onHold,
  confirmMessage,
  disabled = false,
  size,
  className,
  children,
  'data-testid': testId,
}: HoldButtonProps): ReactNode {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const release = (): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const press = (): void => {
    if (disabled || timer.current !== null) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      release();
      onHold();
    }, HOLD_MS);
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button === 0) press();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    press();
  };

  const onKeyUp = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === ' ') event.preventDefault();
    release();
  };

  const onClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (event.detail !== 0) return;
    if (window.confirm(confirmMessage)) onHold();
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size={size}
      disabled={disabled}
      data-testid={testId}
      data-holding={holding}
      onPointerDown={onPointerDown}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={release}
      onContextMenu={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn('relative touch-manipulation overflow-hidden select-none', className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute inset-0 origin-left bg-current/25 transition-transform',
          holding ? 'scale-x-100 duration-2000 ease-linear' : 'scale-x-0 duration-200 ease-out',
        )}
      />
      <span className="relative">{children}</span>
    </Button>
  );
}
