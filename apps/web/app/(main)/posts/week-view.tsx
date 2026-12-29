'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import type { ScheduledSlot } from '@/lib/api';
import type { AttentionCause } from '@/lib/attention-mutes';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { INTL_TAG, type CalendarDay } from './calendar-days';
import { ownerSlot } from './home-days';
import type { PostJoins } from './post-joins';
import { WeekPostCard } from './week-post-card';

export interface WeekViewProps {
  days: CalendarDay[];
  slotsByDay: ReadonlyMap<string, ScheduledSlot[]>;
  joins: PostJoins;
  mutes: readonly AttentionCause[];
  todayKey: string;
  ready: boolean;
  foldPublished: boolean;
}

function slotsOf(slotsByDay: ReadonlyMap<string, ScheduledSlot[]>, key: string): ScheduledSlot[] {
  const slots = slotsByDay.get(key);
  return slots === undefined ? [] : [...slots].sort((a, b) => a.slotAt.localeCompare(b.slotAt));
}

function capitalized(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

function useDayCount(ready: boolean): (count: number) => string {
  const { t } = useI18n();
  return (count) => {
    if (!ready) return '';
    if (count === 0) return t('home.dayEmpty');
    return count === 1 ? t('posts.calendarDayPostCountOne') : t('posts.calendarDayPostCountMany', { count });
  };
}

function DayPostList({ slots, joins, mutes, fold }: { slots: ScheduledSlot[]; joins: PostJoins; mutes: readonly AttentionCause[]; fold: boolean }) {
  const { t } = useI18n();
  const [unfolded, setUnfolded] = useState(false);
  const published = fold && !unfolded ? slots.filter((slot) => slot.status === 'published' && ownerSlot(slot, mutes) === null) : [];
  const shown = slots.filter((slot) => !published.includes(slot));
  return (
    <>
      {published.length > 0 && (
        <Button type="button" variant="outline" className="h-auto min-h-11 w-full gap-1.5 rounded-xl border-dashed bg-transparent px-2 whitespace-normal text-success" onClick={() => setUnfolded(true)}>
          <Check aria-hidden />
          {published.length === 1 ? t('home.alreadyPublishedOne') : t('home.alreadyPublishedMany', { count: published.length })}
        </Button>
      )}
      {shown.map((slot) => <WeekPostCard key={slot.id} slot={slot} joins={joins} mutes={mutes} />)}
    </>
  );
}

export function WeekColumns({ days, slotsByDay, joins, mutes, todayKey, ready, foldPublished }: WeekViewProps) {
  const { t, locale } = useI18n();
  const dayCount = useDayCount(ready);
  const weekday = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'short' });
  const fullDate = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div className="overflow-x-auto" aria-busy={!ready}>
      <div className="grid min-w-4xl grid-cols-7 items-start gap-2">
        {days.map((day) => {
          const slots = slotsOf(slotsByDay, day.key);
          const today = day.key === todayKey;
          return (
            <section key={day.key} data-testid="week-day" data-day={day.key} aria-label={fullDate.format(day.date)} className="flex min-w-0 flex-col gap-2">
              <h3 className={cn('flex items-center gap-2 rounded-xl p-2', today ? 'bg-brand-soft' : 'bg-sunken')}>
                <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-xl font-semibold tabular-nums', today ? 'bg-brand text-white' : 'text-ink')}>
                  {day.date.getDate()}
                </span>
                <span className="min-w-0 text-sm leading-tight font-semibold text-ink">
                  <span className="block truncate">{today ? t('posts.calendarToday') : weekday.format(day.date)}</span>
                  <span className="block truncate text-xs font-medium text-muted-text">{dayCount(slots.length)}</span>
                </span>
              </h3>
              <DayPostList slots={slots} joins={joins} mutes={mutes} fold={foldPublished && today} />
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function WeekDayPicker({ days, slotsByDay, joins, mutes, todayKey, ready, foldPublished }: WeekViewProps) {
  const { locale } = useI18n();
  const dayCount = useDayCount(ready);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const selected = days.find((day) => day.key === pickedKey) ?? days[0];
  const slots = slotsOf(slotsByDay, selected.key);
  const weekday = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'short' });
  const fullDate = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div aria-busy={!ready}>
      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const active = day.key === selected.key;
          const count = slotsOf(slotsByDay, day.key).length;
          return (
            <Button
              key={day.key}
              type="button"
              variant="outline"
              aria-pressed={active}
              aria-label={`${fullDate.format(day.date)}, ${dayCount(count)}`}
              onClick={() => setPickedKey(day.key)}
              className={cn(
                'h-auto min-w-0 flex-col gap-0.5 rounded-xl px-0 py-2 text-xs',
                active ? 'border-ink bg-ink text-on-ink hover:bg-ink hover:text-on-ink' : 'bg-card text-muted-text',
                !active && day.key === todayKey && 'border-brand',
              )}
            >
              <span>{weekday.format(day.date).replace('.', '')}</span>
              <span className={cn('text-lg leading-tight font-semibold', !active && 'text-ink')}>{day.date.getDate()}</span>
              <span className="min-h-4 tabular-nums">{ready && count > 0 ? count : ''}</span>
            </Button>
          );
        })}
      </div>
      <section aria-label={fullDate.format(selected.date)} data-testid="week-day" data-day={selected.key} className="mt-4 flex flex-col gap-2">
        <h3 className="flex items-baseline justify-between gap-2 text-lg font-semibold tracking-tight text-ink">
          <span>{capitalized(fullDate.format(selected.date))}</span>
          <span className="shrink-0 text-sm font-medium text-muted-text">{dayCount(slots.length)}</span>
        </h3>
        <DayPostList key={selected.key} slots={slots} joins={joins} mutes={mutes} fold={foldPublished && selected.key === todayKey} />
      </section>
    </div>
  );
}
