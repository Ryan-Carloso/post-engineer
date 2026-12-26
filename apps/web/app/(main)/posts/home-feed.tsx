'use client';

import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { ScheduledSlot } from '@/lib/api';
import { useRetrySlotMutation } from '@/lib/api-slot-retry';
import { useApiKeysQuery } from '@/lib/api-keys-client';
import { useHasAnyPostQuery, useScheduleRangeQuery } from '@/lib/schedule-range';
import { useUrlState } from '@/hooks/use-url-state';
import { useI18n } from '@/lib/i18n/provider';
import type { Locale } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import PersonaAvatar from '@/components/persona-avatar';
import { isSocialProvider } from '@/lib/contracts/providers';
import { cn } from '@/lib/utils';
import { INTL_TAG, dateFromKey, dayKey } from './calendar-days';
import { NewPostButton } from './day-section';
import { formatTime } from './post-card';
import { useJoinsCoverSlots, usePostJoins, type PostJoins } from './post-joins';
import { AttentionRow, HomeRow, type HomeRowFacts } from './home-row';
import { homeModel, homeRange, shownAt, type HomeModel } from './home-days';
import { StartSteps, type StartProgress } from './start-steps';

const ATTENTION_PREVIEW = 3;
const UPCOMING_LIMIT = 12;
const DAY_MS = 86_400_000;

function dayLabel(key: string, now: Date, locale: Locale): string {
  const tag = INTL_TAG[locale];
  const date = dateFromKey(key);
  const distance = Math.round((date.getTime() - dateFromKey(dayKey(now)).getTime()) / DAY_MS);
  const label = Math.abs(distance) <= 1
    ? new Intl.RelativeTimeFormat(tag, { numeric: 'auto' }).format(distance, 'day')
    : new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', month: 'short' }).format(date);
  return label.charAt(0).toLocaleUpperCase(tag) + label.slice(1);
}

function rowFacts(slot: ScheduledSlot, joins: PostJoins, removedLabel: string): HomeRowFacts {
  const schedule = joins.scheduleById.get(slot.scheduleId);
  if (schedule === undefined) return { personaName: null, providers: [] };
  const personaName = schedule.personaId === null ? null : joins.personaNameById.get(schedule.personaId) ?? removedLabel;
  return { personaName, providers: schedule.providers.filter(isSocialProvider) };
}

function useHeadline(model: HomeModel): string {
  const { t } = useI18n();
  const attention = model.attention.length;
  const waiting = model.days.reduce((total, day) => total + day.slots.length, 0);
  if (attention === 1) return t('home.headlineAttentionOne');
  if (attention > 1) return t('home.headlineAttentionMany', { count: attention });
  if (waiting === 1) return t('home.headlineScheduledOne');
  if (waiting > 1) return t('home.headlineScheduledMany', { count: waiting });
  return t(model.recent.length > 0 ? 'home.headlineClear' : 'home.headlineQuiet');
}

function PersonaChips({ joins, selected, onSelect }: { joins: PostJoins; selected: string | null; onSelect: (id: string | null) => void }) {
  const { t } = useI18n();
  if (joins.personaPhotoById.size < 2) return null;
  const chipClass = (active: boolean): string => cn(
    'h-10 shrink-0 gap-2 rounded-full border px-4 text-sm font-medium',
    active ? 'border-ink bg-card text-ink' : 'border-transparent bg-sunken text-muted-text hover:text-ink',
  );
  return (
    <div role="group" aria-label={t('home.personaFilter')} className="-mx-4 mt-6 flex scrollbar-none gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <Button type="button" variant="ghost" aria-pressed={selected === null} onClick={() => onSelect(null)} className={chipClass(selected === null)}>
        {t('home.allPersonas')}
      </Button>
      {[...joins.personaPhotoById].map(([id, persona]) => (
        <Button key={id} type="button" variant="ghost" aria-pressed={selected === id} onClick={() => onSelect(id)} className={cn(chipClass(selected === id), 'pl-1.5')}>
          <PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={28} />
          {persona.name}
        </Button>
      ))}
    </div>
  );
}

interface AttentionSectionProps {
  slots: ScheduledSlot[];
  facts: (slot: ScheduledSlot) => HomeRowFacts;
  retry: ReturnType<typeof useRetrySlotMutation>;
}

function AttentionSection({ slots, facts, retry }: AttentionSectionProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (slots.length === 0) return null;
  const shown = expanded ? slots : slots.slice(0, ATTENTION_PREVIEW);
  const hidden = slots.length - shown.length;
  return (
    <Card as="section" aria-label={t('home.attention')} data-testid="home-attention">
      <ul className="divide-y divide-hairline">
        {shown.map((slot) => (
          <AttentionRow
            key={slot.id}
            slot={slot}
            facts={facts(slot)}
            retrying={retry.isPending}
            retryFailed={retry.isError && retry.variables === slot.id}
            onRetry={() => retry.mutate(slot.id)}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <Button type="button" variant="ghost" size="sm" className="mt-4 text-ink hover:bg-sunken" onClick={() => setExpanded(true)}>
          {t('home.showMore', { count: hidden })}
        </Button>
      )}
    </Card>
  );
}

function UpcomingSection({ model, now, facts }: { model: HomeModel; now: Date; facts: (slot: ScheduledSlot) => HomeRowFacts }) {
  const { t, locale } = useI18n();
  const total = model.days.reduce((count, day) => count + day.slots.length, 0);
  if (total === 0) return null;
  const visible = model.days.flatMap((day) => day.slots).slice(0, UPCOMING_LIMIT);
  const shownIds = new Set(visible.map((slot) => slot.id));
  return (
    <section aria-label={t('home.upcoming')} data-testid="home-upcoming" className="space-y-8">
      {model.days.map((day) => {
        const slots = day.slots.filter((slot) => shownIds.has(slot.id));
        if (slots.length === 0) return null;
        return (
          <div key={day.key}>
            <h2 className="mb-2 text-xl font-semibold tracking-tight text-ink">{dayLabel(day.key, now, locale)}</h2>
            <div className="-mx-2 motion-stagger">{slots.map((slot) => <HomeRow key={slot.id} slot={slot} facts={facts(slot)} />)}</div>
          </div>
        );
      })}
      {total > visible.length && (
        <Button asChild variant="outline" size="sm"><Link href="/posts?view=calendar">{t('home.seeCalendar')}</Link></Button>
      )}
    </section>
  );
}

function RecentSection({ slots, facts }: { slots: ScheduledSlot[]; facts: (slot: ScheduledSlot) => HomeRowFacts }) {
  const { t } = useI18n();
  if (slots.length === 0) return null;
  return (
    <section aria-label={t('home.recent')} data-testid="home-recent">
      <h2 className="mb-2 text-xl font-semibold tracking-tight text-ink">{t('home.recent')}</h2>
      <div className="-mx-2">{slots.map((slot) => <HomeRow key={slot.id} slot={slot} facts={facts(slot)} />)}</div>
    </section>
  );
}

function useStartProgress(joins: PostJoins, enabled: boolean): StartProgress | null {
  const keysQuery = useApiKeysQuery(enabled);
  const agent = keysQuery.data?.some((key) => key.revokedAt === null) === true;
  if (!enabled) return null;
  return { network: joins.accountOptions.length > 0, persona: joins.personaNameById.size > 0, agent };
}

export function HomeFeed({ toggle }: { toggle: ReactNode }) {
  const { t, locale } = useI18n();
  const url = useUrlState();
  const [now] = useState(() => new Date());
  const range = useMemo(() => homeRange(now), [now]);
  const joins = usePostJoins();
  const retry = useRetrySlotMutation();
  const rangeQuery = useScheduleRangeQuery(range.key, range.from, range.to, true);
  const slots = rangeQuery.data?.slots;
  useJoinsCoverSlots(slots, joins);

  const persona = url.get('persona');
  const model = useMemo(() => {
    if (slots === undefined) return homeModel([], now);
    return homeModel(persona === null ? slots : slots.filter((slot) => joins.scheduleById.get(slot.scheduleId)?.personaId === persona), now);
  }, [slots, persona, joins.scheduleById, now]);

  const failed = rangeQuery.isError || joins.isError;
  const ready = !failed && slots !== undefined && !joins.isLoading && !joins.accountsLoading;
  const rangeIsEmpty = ready && slots.length === 0;
  const hasAnyPostQuery = useHasAnyPostQuery(rangeIsEmpty);
  const isNew = rangeIsEmpty && !joins.accountsError && hasAnyPostQuery.data === false;
  const progress = useStartProgress(joins, isNew);
  const headline = useHeadline(model);
  const loading = !failed && (!ready || (rangeIsEmpty && hasAnyPostQuery.isLoading));
  const facts = (slot: ScheduledSlot): HomeRowFacts => rowFacts(slot, joins, t('posts.personaFallback'));

  if (failed) {
    return (
      <EmptyState
        tone="error"
        titleAs="h1"
        icon={TriangleAlert}
        title={t('posts.loadErrorSupporting')}
        action={(
          <Button type="button" onClick={() => { void rangeQuery.refetch(); joins.refetch(); }}>{t('posts.loadErrorRetry')}</Button>
        )}
      />
    );
  }
  if (loading) return <DeferredLoading loading label={t('posts.loadingPosts')} className="py-24" />;
  if (progress !== null) {
    return (
      <div className="mx-auto max-w-3xl space-y-8">
        <PageHeader title={t('home.startTitle')} />
        <StartSteps progress={progress} />
      </div>
    );
  }

  const next = model.next;
  const note = next === null
    ? undefined
    : t('home.nextPost', { when: `${dayLabel(dayKey(new Date(next.slotAt)), now, locale).toLocaleLowerCase(INTL_TAG[locale])}, ${formatTime(shownAt(next), locale)}` });
  const quiet = model.attention.length === 0 && next === null && model.recent.length === 0;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={headline} description={note} actions={toggle} className="flex-nowrap items-start" />
      <PersonaChips joins={joins} selected={persona} onSelect={(id) => url.setParam('persona', id)} />
      <div className="mt-8 space-y-10">
        <AttentionSection slots={model.attention} facts={facts} retry={retry} />
        <UpcomingSection model={model} now={now} facts={facts} />
        <RecentSection slots={model.recent} facts={facts} />
        {quiet && <NewPostButton />}
      </div>
    </div>
  );
}
