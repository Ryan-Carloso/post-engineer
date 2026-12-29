'use client';

import type { ScheduledSlot } from '@/lib/api';
import type { AttentionCause } from '@/lib/attention-mutes';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { INTL_TAG, type CalendarDay } from './calendar-days';
import { ownerSlot } from './home-days';
import { PersonaMark } from './persona-mark';
import type { PostJoins } from './post-joins';
import { countByPersona } from './slot-persona';
import { calendarGroupOf } from './status';

interface MonthGridProps {
  weeks: CalendarDay[][];
  slotsByDay: ReadonlyMap<string, ScheduledSlot[]>;
  joins: PostJoins;
  mutes: readonly AttentionCause[];
  todayKey: string;
  ready: boolean;
  label: string;
  onPickDay: (key: string) => void;
}

const NO_SLOTS: readonly ScheduledSlot[] = [];

function MonthDay({ day, slots, joins, mutes, today, onPick }: { day: CalendarDay; slots: readonly ScheduledSlot[]; joins: PostJoins; mutes: readonly AttentionCause[]; today: boolean; onPick: () => void }) {
  const { t, locale } = useI18n();
  const people = countByPersona(slots, joins, { none: t('posts.noPersona'), removed: t('posts.personaFallback') });
  const failed = slots.filter((slot) => calendarGroupOf(slot.status) === 'failed' && ownerSlot(slot, mutes) !== null).length;
  const failedText = failed === 1 ? t('home.failedOne') : t('home.failedMany', { count: failed });
  const label = [
    new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'long', day: 'numeric', month: 'long' }).format(day.date),
    ...people.map(({ persona, count }) => `${persona.name}: ${count}`),
    ...(failed > 0 ? [failedText] : []),
  ].join(', ');
  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={label}
      data-date={day.key}
      onClick={onPick}
      className={cn(
        'size-full min-h-24 flex-col items-stretch justify-start gap-1.5 rounded-none px-0.5 py-1.5 whitespace-normal focus-visible:ring-offset-0 focus-visible:ring-inset sm:min-h-32 sm:gap-2 sm:p-2',
        today && 'bg-brand-soft hover:bg-brand-soft',
      )}
    >
      <span className="flex flex-wrap items-center justify-center gap-1 sm:justify-between">
        <span className={cn('flex size-7 items-center justify-center rounded-full text-sm tabular-nums', today ? 'bg-brand text-white' : 'text-ink')}>
          {day.date.getDate()}
        </span>
        {failed > 0 && (
          <span className="hidden rounded-full bg-destructive-soft px-2 py-0.5 text-xs text-destructive sm:inline">{failedText}</span>
        )}
      </span>
      <span className="flex flex-wrap justify-center gap-x-2 gap-y-1.5 sm:gap-x-4 sm:gap-y-2">
        {people.map(({ persona, count }) => (
          <span key={persona.key} title={persona.name} data-testid="month-persona" className="flex flex-col items-center gap-1 sm:gap-1.5">
            <PersonaMark persona={persona} size={18} className="sm:hidden" />
            <PersonaMark persona={persona} size={32} className="hidden sm:flex" />
            <span className="text-xs leading-none font-semibold text-ink tabular-nums sm:text-sm sm:leading-none">{count}</span>
          </span>
        ))}
      </span>
      {failed > 0 && (
        <span className="mx-auto rounded-md bg-destructive-soft px-1 text-xs text-destructive sm:hidden">{failedText}</span>
      )}
    </Button>
  );
}

export function MonthGrid({ weeks, slotsByDay, joins, mutes, todayKey, ready, label, onPickDay }: MonthGridProps) {
  const { locale } = useI18n();
  const long = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'long' });
  const short = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'short' });
  return (
    <div
      role="group"
      aria-label={label}
      aria-busy={!ready}
      data-posts-calendar-month
      className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-line bg-line"
    >
      {weeks[0].map(({ key, date }) => (
        <span key={key} aria-hidden className="bg-sunken py-2 text-center text-xs text-muted-text sm:text-sm">
          <span className="md:hidden">{short.format(date).replace('.', '')}</span>
          <span className="hidden md:inline">{long.format(date).replace('-feira', '')}</span>
        </span>
      ))}
      {weeks.flat().map((day) => (
        <div key={day.key} className={day.inMonth ? 'min-w-0 bg-card' : 'min-w-0 bg-surface'}>
          {day.inMonth && (
            <MonthDay
              day={day}
              slots={slotsByDay.get(day.key) ?? NO_SLOTS}
              joins={joins}
              mutes={mutes}
              today={day.key === todayKey}
              onPick={() => onPickDay(day.key)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
