'use client';

import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ChevronsLeft } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const AXIS_LOCK_PX = 8;

interface SwipeRowProps {
  actionsLabel: string;
  actions: ReactNode;
  children: ReactNode;
}

interface Swipe {
  startX: number;
  startY: number;
  from: number;
  width: number;
  locked: boolean;
}

export function SwipeRow({ actionsLabel, actions, children }: SwipeRowProps): React.ReactElement {
  const actionsRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const [offset, setOffset] = useState(0);
  const [grabbed, setGrabbed] = useState(false);

  const openWidth = (): number => actionsRef.current?.offsetWidth ?? 0;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType !== 'touch') return;
    swipe.current = { startX: event.clientX, startY: event.clientY, from: offset, width: openWidth(), locked: false };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = swipe.current;
    if (current === null) return;
    const x = event.clientX - current.startX;
    if (!current.locked) {
      if (Math.abs(x) < AXIS_LOCK_PX || Math.abs(x) < Math.abs(event.clientY - current.startY)) return;
      current.locked = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setGrabbed(true);
    }
    setOffset(Math.min(0, Math.max(-current.width, current.from + x)));
  };

  const onPointerEnd = (): void => {
    const current = swipe.current;
    swipe.current = null;
    setGrabbed(false);
    if (current?.locked === true) setOffset(offset < -current.width / 2 ? -current.width : 0);
  };

  return (
    <Card
      padding="none"
      variant="clipped"
      data-grabbed={grabbed}
      className={cn(
        'relative bg-sunken transition duration-200 ease-out pointer-fine:flex pointer-fine:items-center pointer-fine:bg-card',
        grabbed && 'z-10 scale-102 shadow-lg',
      )}
    >
      <div
        data-swipe-surface=""
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={{ transform: offset === 0 ? undefined : `translateX(${offset}px)` }}
        className={cn(
          'relative z-10 flex min-w-0 flex-1 touch-pan-y items-center gap-2 bg-card p-4',
          !grabbed && 'transition-transform duration-200 ease-out',
        )}
      >
        <div className="min-w-0 flex-1">{children}</div>
        <button
          type="button"
          aria-label={actionsLabel}
          aria-expanded={offset !== 0}
          onClick={() => setOffset(offset === 0 ? -openWidth() : 0)}
          className="hidden size-11 shrink-0 items-center justify-center rounded-lg text-faint pointer-coarse:inline-flex"
        >
          <ChevronsLeft aria-hidden="true" className={cn('size-4 transition-transform', offset !== 0 && 'rotate-180')} />
        </button>
      </div>
      <div
        ref={actionsRef}
        onFocus={() => {
          if (window.matchMedia('(pointer: coarse)').matches) setOffset(-openWidth());
        }}
        className="flex shrink-0 items-center gap-1 pr-4 pointer-coarse:absolute pointer-coarse:inset-y-0 pointer-coarse:right-0 pointer-coarse:px-3"
      >
        {actions}
      </div>
    </Card>
  );
}
