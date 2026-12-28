'use client';

import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { enUS, ptBR } from 'react-day-picker/locale';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useI18n } from '@/lib/i18n/provider';
import { PERSONA_SERIES_MAX_DAYS } from '@/lib/metrics/metrics-query';
import { cn } from '@/lib/utils';

export interface DayRange {
  from: string;
  to: string;
}

function dayOf(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

function dateOf(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

export function PersonaDateRange({ value, onChange, dayLabel }: {
  value: DayRange | null;
  onChange: (range: DayRange) => void;
  dayLabel: (date: string) => string;
}): React.ReactElement {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<Date | null>(null);
  const today = dateOf(new Date().toISOString().slice(0, 10));
  const applied = value === null ? undefined : { from: dateOf(value.from), to: dateOf(value.to) };
  const selected: DateRange | undefined = start === null ? applied : { from: start, to: undefined };

  const toggle = (next: boolean): void => {
    setOpen(next);
    setStart(null);
  };
  const pick = (day: Date): void => {
    if (start === null) {
      setStart(day);
      return;
    }
    const [from, to] = day < start ? [day, start] : [start, day];
    onChange({ from: dayOf(from), to: dayOf(to) });
    toggle(false);
  };
  const limit = (offset: number): Date | undefined => (
    start === null ? undefined : new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset)
  );
  const earliest = limit(1 - PERSONA_SERIES_MAX_DAYS);
  const latest = limit(PERSONA_SERIES_MAX_DAYS - 1);

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-pressed={value !== null}
          className={cn(
            'min-h-9 gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
            value === null ? 'text-muted-text hover:text-ink' : 'bg-card text-ink shadow-sm hover:bg-card',
          )}
        >
          <CalendarDays aria-hidden className="size-4" />
          {value === null ? t('personaKit.pickDates') : `${dayLabel(value.from)} – ${dayLabel(value.to)}`}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-0">
        <Calendar
          mode="range"
          className="bg-transparent"
          selected={selected}
          onDayClick={(day, modifiers) => { if (!modifiers.disabled) pick(day); }}
          defaultMonth={applied === undefined ? today : applied.to}
          disabled={[
            { after: latest !== undefined && latest < today ? latest : today },
            ...(earliest === undefined ? [] : [{ before: earliest }]),
          ]}
          locale={locale === 'pt' ? ptBR : enUS}
        />
        <p className="px-4 pb-3 text-xs text-muted-text">
          {start === null ? t('personaKit.pickStart') : t('personaKit.pickEnd')}
        </p>
      </PopoverContent>
    </Popover>
  );
}
