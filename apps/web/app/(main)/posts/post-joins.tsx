'use client';

import { useCallback, useEffect, useMemo } from 'react';
import { FilterX } from 'lucide-react';
import { useSchedulesQuery, usePersonaListQuery, type ScheduleConfig, type ScheduledSlot } from '@/lib/api';
import { SOCIAL_PROVIDERS, isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';
import { useUrlState } from '@/hooks/use-url-state';
import { useI18n } from '@/lib/i18n/provider';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import PersonaAvatar from '@/components/persona-avatar';
import { personaRing } from './slot-persona';
import type { PersonaPhoto } from './calendar-days';
import {
  CALENDAR_GROUP_KEY,
  POST_STATUS_FILTER_ORDER,
  calendarGroupOf,
  type PostStatusFilter,
} from './status';

type ProviderFilter = 'all' | SocialProvider;

export const POSTS_NO_PERSONA = '^@none';

export interface PostJoins {
  scheduleById: Map<string, ScheduleConfig>;
  personaNameById: Map<string, string>;
  personaPhotoById: Map<string, PersonaPhoto>;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

export function usePostJoins(): PostJoins {
  const schedulesQuery = useSchedulesQuery();
  const personasQuery = usePersonaListQuery();

  const scheduleById = useMemo(
    () => new Map((schedulesQuery.data ?? []).map((schedule) => [schedule.id, schedule])),
    [schedulesQuery.data],
  );
  const personaNameById = useMemo(
    () => new Map((personasQuery.data ?? []).map((persona) => [persona.id, persona.name])),
    [personasQuery.data],
  );
  const personaPhotoById = useMemo(
    () =>
      new Map(
        (personasQuery.data ?? []).map((persona) => [
          persona.id,
          { avatarUrl: persona.avatarUrl, photoUrl: persona.photoUrl, name: persona.name },
        ]),
      ),
    [personasQuery.data],
  );
  const { refetch: refetchSchedules } = schedulesQuery;
  const { refetch: refetchPersonas } = personasQuery;
  const refetch = useCallback(() => {
    void refetchSchedules();
    void refetchPersonas();
  }, [refetchSchedules, refetchPersonas]);

  return {
    scheduleById,
    personaNameById,
    personaPhotoById,
    isLoading: schedulesQuery.isLoading || personasQuery.isLoading,
    isError: schedulesQuery.isError || personasQuery.isError,
    refetch,
  };
}

export function useJoinsCoverSlots(slots: ScheduledSlot[] | undefined, joins: PostJoins): void {
  const { scheduleById, isLoading, isError, refetch } = joins;
  useEffect(() => {
    if (slots === undefined || isLoading || isError) return;
    if (slots.some((slot) => !scheduleById.has(slot.scheduleId))) refetch();
  }, [slots, scheduleById, isLoading, isError, refetch]);
}

export interface PostFilters {
  provider: ProviderFilter;
  persona: string;
  status: PostStatusFilter;
  hasActiveFilter: boolean;
  setProvider: (next: ProviderFilter) => void;
  setPersona: (next: string) => void;
  setStatus: (next: PostStatusFilter) => void;
  clear: () => void;
  passes: (slot: ScheduledSlot) => boolean;
}

export function usePostFilters(joins: PostJoins): PostFilters {
  const { scheduleById } = joins;
  const url = useUrlState();
  const providerParam = url.get('provider');
  const provider: ProviderFilter = providerParam !== null && isSocialProvider(providerParam) ? providerParam : 'all';
  const persona = url.get('persona') ?? 'all';
  const statusParam = url.get('status');
  const status: PostStatusFilter = POST_STATUS_FILTER_ORDER.find((candidate) => candidate === statusParam) ?? 'all';
  const setProvider = useCallback((next: ProviderFilter): void => {
    url.setParam('provider', next === 'all' ? null : next);
  }, [url]);
  const setPersona = useCallback((next: string): void => {
    url.setParam('persona', next === 'all' ? null : next);
  }, [url]);
  const setStatus = useCallback((next: PostStatusFilter): void => {
    url.setParam('status', next === 'all' ? null : next);
  }, [url]);
  const passes = useCallback(
    (slot: ScheduledSlot): boolean => {
      const schedule = scheduleById.get(slot.scheduleId);
      if (!schedule) return false;
      if (status !== 'all' && calendarGroupOf(slot.status) !== status) return false;
      if (provider !== 'all' && !schedule.providers.includes(provider)) return false;
      if (persona === POSTS_NO_PERSONA) return schedule.personaId === null;
      if (persona !== 'all' && schedule.personaId !== persona) return false;
      return true;
    },
    [scheduleById, provider, persona, status],
  );
  const clear = useCallback((): void => {
    url.setParams({ provider: null, persona: null, status: null });
  }, [url]);
  const hasActiveFilter = provider !== 'all' || persona !== 'all' || status !== 'all';
  return { provider, persona, status, hasActiveFilter, setProvider, setPersona, setStatus, clear, passes };
}

const TRIGGER_CLASS =
  'h-9 w-full rounded-lg border-input bg-card px-3 text-sm font-medium text-primary sm:w-44';
const SELECT_DISABLED_CLASS = 'border-line bg-sunken/90 text-muted-foreground saturate-50';
const SELECT_CHEVRON_HIDDEN_CLASS = '[&>svg]:hidden';
const SELECT_ACTIVE_CLASS = 'border-primary bg-info-soft ring-1 ring-primary';

export function PersonaChips({ joins, selected, onSelect }: { joins: PostJoins; selected: string; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const personaIds = [...joins.personaPhotoById.keys()];
  const hasNoPersona = [...joins.scheduleById.values()].some((schedule) => schedule.personaId === null);
  if (personaIds.length + (hasNoPersona ? 1 : 0) < 2) return null;
  const chipClass = (active: boolean): string => cn(
    'h-11 shrink-0 gap-3 rounded-full border px-4 text-sm font-medium',
    active ? 'border-ink bg-card text-ink' : 'border-transparent bg-sunken text-muted-text hover:text-ink',
  );
  return (
    <div role="group" aria-label={t('home.personaFilter')} className="-mx-4 flex scrollbar-none gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
      <Button type="button" variant="ghost" aria-pressed={selected === 'all'} onClick={() => onSelect('all')} className={chipClass(selected === 'all')}>
        {t('home.allPersonas')}
      </Button>
      {[...joins.personaPhotoById].map(([id, persona]) => (
        <Button key={id} type="button" variant="ghost" aria-pressed={selected === id} onClick={() => onSelect(id)} className={cn(chipClass(selected === id), 'pl-2.5')}>
          <PersonaAvatar
            name={persona.name}
            avatarUrl={persona.avatarUrl}
            photoUrl={persona.photoUrl}
            size={26}
            className={cn('ring-2 ring-offset-1 ring-offset-card [&_span]:text-xs', personaRing(personaIds, id))}
          />
          {persona.name}
        </Button>
      ))}
      {hasNoPersona && (
        <Button type="button" variant="ghost" aria-pressed={selected === POSTS_NO_PERSONA} onClick={() => onSelect(POSTS_NO_PERSONA)} className={chipClass(selected === POSTS_NO_PERSONA)}>
          {t('posts.noPersona')}
        </Button>
      )}
    </div>
  );
}

export function PostFiltersBar({
  filters,
  disabled = false,
  unavailable = false,
}: {
  filters: PostFilters;
  disabled?: boolean;
  unavailable?: boolean;
}) {
  const { t } = useI18n();
  const inert = disabled || unavailable;
  return (
    <div
      className={cn(
        'grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center',
        unavailable && 'pointer-events-none',
      )}
      aria-disabled={unavailable ? true : undefined}
    >
      <SelectField
        id="posts-filter-provider"
        aria-label={t('posts.filterProvider')}
        value={filters.provider}
        disabled={inert}
        onValueChange={(value) => {
          const next = SOCIAL_PROVIDERS.find((item) => item === value) ?? 'all';
          filters.setProvider(next);
        }}
        options={[
          { value: 'all', label: t('posts.allProviders') },
          ...SOCIAL_PROVIDERS.map((item) => ({ value: item, label: PROVIDER_LABELS[item] })),
        ]}
        className={cn(
          TRIGGER_CLASS,
          filters.provider !== 'all' && !unavailable && SELECT_ACTIVE_CLASS,
          inert && SELECT_DISABLED_CLASS,
          inert && SELECT_CHEVRON_HIDDEN_CLASS,
        )}
      />
      <SelectField
        id="posts-filter-status"
        aria-label={t('posts.filterStatus')}
        value={filters.status}
        disabled={inert}
        onValueChange={(value) => {
          const next = POST_STATUS_FILTER_ORDER.find((item) => item === value) ?? 'all';
          filters.setStatus(next);
        }}
        options={[
          { value: 'all', label: t('posts.allStatuses') },
          ...POST_STATUS_FILTER_ORDER.map((item) => ({ value: item, label: t(CALENDAR_GROUP_KEY[item]) })),
        ]}
        className={cn(
          TRIGGER_CLASS,
          filters.status !== 'all' && !unavailable && SELECT_ACTIVE_CLASS,
          inert && SELECT_DISABLED_CLASS,
          inert && SELECT_CHEVRON_HIDDEN_CLASS,
        )}
      />
      {filters.hasActiveFilter && (
        <Button type="button" variant="ghost" className="h-9 gap-1.5 justify-self-start text-primary hover:bg-sunken hover:text-primary" onClick={filters.clear}>
          <FilterX aria-hidden />
          {t('posts.clearFilters')}
        </Button>
      )}
    </div>
  );
}
