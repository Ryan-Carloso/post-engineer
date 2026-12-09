'use client';

import type { ReactNode } from 'react';
import type { ScheduledSlot } from '@/lib/api';
import { SlotCard, type PostJoins } from './post-joins';

export function DayPosts({
  pending,
  slots,
  joins,
  hasAccess,
  empty,
}: {
  pending: boolean;
  slots: ScheduledSlot[];
  joins: PostJoins;
  hasAccess: boolean;
  empty: ReactNode;
}) {
  if (pending) {
    return (
      <div aria-busy="true" className="grid grid-cols-1 gap-2 sm:max-md:grid-cols-2">
        {[0, 1].map((index) => (
          <div key={index} className="skeleton-shimmer h-32 rounded-xl" />
        ))}
      </div>
    );
  }
  if (slots.length === 0) return <>{empty}</>;
  return (
    <div className="grid grid-cols-1 gap-2 sm:max-md:grid-cols-2">
      {slots.map((slot) => (
        <SlotCard key={slot.id} slot={slot} joins={joins} timeOnly hasAccess={hasAccess} />
      ))}
    </div>
  );
}
