'use client';

import { useState } from 'react';
import { motionEnabled } from '@/lib/motion';
import { cn } from '@/lib/utils';

interface RollingNumberProps {
  value: string;
  amount: number | null;
  pulse?: boolean;
  className?: string;
}

interface Roll {
  value: string;
  amount: number | null;
  previous: string | null;
  direction: 'up' | 'down';
  revision: number;
}

function nextRoll(current: Roll, value: string, amount: number | null): Roll {
  const comparable = current.amount !== null && amount !== null && current.amount !== amount;
  return {
    value,
    amount,
    previous: comparable && motionEnabled() ? current.value : null,
    direction: comparable && Number(amount) < Number(current.amount) ? 'down' : 'up',
    revision: current.revision + 1,
  };
}

function rollingDigits(roll: Roll, previous: string): React.ReactElement[] {
  const offset = previous.length - roll.value.length;
  return Array.from(roll.value, (digit, index) => {
    const before = previous.charAt(index + offset);
    const fromRight = roll.value.length - index;
    if (before === digit) return <span key={`${fromRight}`}>{digit}</span>;
    return (
      <span
        key={`${fromRight}:${roll.revision}`}
        data-before={before}
        data-direction={roll.direction}
        className="motion-digit"
      >
        <span>{digit}</span>
      </span>
    );
  });
}

export function RollingNumber({ value, amount, pulse = false, className }: RollingNumberProps): React.ReactElement {
  const [roll, setRoll] = useState<Roll>({ value, amount, previous: null, direction: 'up', revision: 0 });
  if (roll.value !== value || roll.amount !== amount) setRoll(nextRoll(roll, value, amount));

  if (roll.previous === null) return <span className={cn('tabular-nums', className)}>{value}</span>;
  return (
    <span
      key={pulse ? roll.revision : undefined}
      className={cn('inline-block tabular-nums', pulse && 'motion-pop', className)}
    >
      <span className="sr-only">{roll.value}</span>
      <span aria-hidden="true" className="whitespace-pre">{rollingDigits(roll, roll.previous)}</span>
    </span>
  );
}
