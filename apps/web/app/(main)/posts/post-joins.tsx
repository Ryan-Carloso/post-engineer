'use client';

import { useCallback, useEffect, useMemo } from 'react';
import { FilterX } from 'lucide-react';
import { useSchedulesQuery, usePersonaListQuery, type ScheduleConfig, type ScheduledSlot } from '@/lib/api';
import { SOCIAL_PROVIDERS, isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';
import { useUrlState } from '@/hooks/use-url-state';
import { useSocialAccountsQueryWhenEnabled } from '@/lib/social-accounts-queries';
import { useI18n } from '@/lib/i18n/provider';
import { PROVIDER_LABELS, accountOption, type AccountOption } from '@/lib/account-options';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { FieldLabel } from '@/components/ui/form-field';
import { cn } from '@/lib/utils';
import { resolveSlotAccounts } from './post-card';
import { PostRow } from './post-row';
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
  accountOptions: AccountOption[];
  isLoading: boolean;
  isError: boolean;
  accountsLoading: boolean;
  accountsError: boolean;
  refetch: () => void;
}

export function usePostJoins({ withAccounts = true }: { withAccounts?: boolean } = {}): PostJoins {
  const schedulesQuery = useSchedulesQuery();
  const personasQuery = usePersonaListQuery();
  const accountsQuery = useSocialAccountsQueryWhenEnabled(withAccounts);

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
  const accountOptions: AccountOption[] = useMemo(
    () => (accountsQuery.data?.accounts ?? []).map(accountOption),
    [accountsQuery.data],
  );
  const { refetch: refetchSchedules } = schedulesQuery;
  const { refetch: refetchPersonas } = personasQuery;
  const { refetch: refetchAccounts } = accountsQuery;
  const refetch = useCallback(() => {
    void refetchSchedules();
    void refetchPersonas();
    void refetchAccounts();
  }, [refetchSchedules, refetchPersonas, refetchAccounts]);

  return {
    scheduleById,
    personaNameById,
    personaPhotoById,
    accountOptions,
    isLoading: schedulesQuery.isLoading || personasQuery.isLoading,
    isError: schedulesQuery.isError || personasQuery.isError,
    accountsLoading: accountsQuery.isLoading,
    accountsError: accountsQuery.isError,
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
  personas: { id: string; name: string }[];
  hasActiveFilter: boolean;
  setProvider: (next: ProviderFilter) => void;
  setPersona: (next: string) => void;
  setStatus: (next: PostStatusFilter) => void;
  clear: () => void;
  passes: (slot: ScheduledSlot) => boolean;
}

export function usePostFilters(joins: PostJoins): PostFilters {
  const { scheduleById, personaNameById } = joins;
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
  const personas = useMemo(
    () => [...personaNameById.entries()].map(([id, name]) => ({ id, name })),
    [personaNameById],
  );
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
  return { provider, persona, status, personas, hasActiveFilter, setProvider, setPersona, setStatus, clear, passes };
}

const TRIGGER_CLASS =
  'h-10 w-full rounded-xl border-input bg-card px-3 text-sm font-medium text-primary sm:w-48';
const SELECT_DISABLED_CLASS = 'border-line bg-sunken/90 text-muted-foreground saturate-50';
const SELECT_CHEVRON_HIDDEN_CLASS = '[&>svg]:hidden';
const SELECT_ACTIVE_CLASS = 'border-primary bg-info-soft ring-1 ring-primary';
const FILTER_FIELD_CLASS = 'flex min-w-0 flex-col gap-1';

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
        'mt-3 grid grid-cols-2 gap-3 sm:mt-4 sm:flex sm:flex-wrap sm:items-end',
        unavailable && 'pointer-events-none',
      )}
      aria-disabled={unavailable ? true : undefined}
    >
      <div className={FILTER_FIELD_CLASS}>
        <FieldLabel htmlFor="posts-filter-provider">{t('posts.filterProvider')}</FieldLabel>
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
      </div>
      <div className={FILTER_FIELD_CLASS}>
        <FieldLabel htmlFor="posts-filter-persona">{t('posts.filterPersona')}</FieldLabel>
        <SelectField
          id="posts-filter-persona"
          aria-label={t('posts.filterPersona')}
          value={filters.persona}
          disabled={inert}
          onValueChange={filters.setPersona}
          options={[
            { value: 'all', label: t('posts.allPersonas') },
            ...filters.personas.map((item) => ({ value: item.id, label: item.name })),
            { value: POSTS_NO_PERSONA, label: t('posts.noPersona') },
          ]}
          className={cn(
            TRIGGER_CLASS,
            filters.persona !== 'all' && !unavailable && SELECT_ACTIVE_CLASS,
            inert && SELECT_DISABLED_CLASS,
            inert && SELECT_CHEVRON_HIDDEN_CLASS,
          )}
        />
      </div>
      <div className={cn(FILTER_FIELD_CLASS, 'col-span-2 sm:col-span-1')}>
        <FieldLabel htmlFor="posts-filter-status">{t('posts.filterStatus')}</FieldLabel>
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
      </div>
      {filters.hasActiveFilter && (
        <Button type="button" variant="ghost" className="col-span-2 h-10 gap-1.5 justify-self-start text-primary hover:bg-sunken hover:text-primary" onClick={filters.clear}>
          <FilterX aria-hidden />
          {t('posts.clearFilters')}
        </Button>
      )}
    </div>
  );
}

export function SlotCard({ slot, joins, timeOnly = false }: { slot: ScheduledSlot; joins: PostJoins; timeOnly?: boolean }) {
  const { t, locale } = useI18n();
  const schedule = joins.scheduleById.get(slot.scheduleId);
  const personaId = schedule?.personaId ?? null;
  const personaName = personaId === null ? t('posts.noPersona') : joins.personaNameById.get(personaId) ?? t('posts.personaFallback');
  return (
    <PostRow
      slot={slot}
      personaName={personaName}
      accounts={resolveSlotAccounts(schedule, joins.accountOptions)}
      locale={locale}
      timeOnly={timeOnly}
    />
  );
}
