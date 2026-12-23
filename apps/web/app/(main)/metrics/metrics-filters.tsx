'use client';

import { useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FieldLabel } from '@/components/ui/form-field';
import { SelectField } from '@/components/ui/select';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import type { MetricsQuery } from '@/lib/metrics/metrics-query';
import { isSocialProvider } from '@/lib/providers/registry';
import { PanelDescription, PanelFooter, PanelHeader, PanelTitle } from '@/components/ui/panel';

const FILTER_ALL = 'all';

interface FilterOption {
  value: string;
  label: string;
}

export type MetricsFilterPatch = Pick<MetricsQuery, 'provider'>;

export const EMPTY_FILTERS: MetricsFilterPatch = {
  provider: null,
};

interface MetricsFilterSheetProps {
  filters: MetricsFilterPatch;
  onApply: (filters: MetricsFilterPatch) => void;
  providerOptions: FilterOption[];
}

export function MetricsFilterSheet({
  filters,
  onApply,
  providerOptions,
}: MetricsFilterSheetProps): React.ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<MetricsFilterPatch>(filters);
  const activeCount = countActive(filters);

  const handleOpenChange = (next: boolean): void => {
    if (next) setDraft(filters);
    setOpen(next);
  };
  const apply = (): void => {
    onApply(draft);
    setOpen(false);
  };
  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={activeCount > 0 ? t('metrics.filtersActive', { count: activeCount }) : t('metrics.filtersButton')}
        >
          <SlidersHorizontal />
          {t('metrics.filtersButton')}
          {activeCount > 0 && <Badge className="ml-1 rounded-full px-1.5">{activeCount}</Badge>}
        </Button>
      </SheetTrigger>
      <SheetContent className="flex flex-col gap-4">
        <PanelHeader>
          <PanelTitle>{t('metrics.filtersTitle')}</PanelTitle>
          <PanelDescription>{t('metrics.filtersDescription')}</PanelDescription>
        </PanelHeader>
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto">
          <FilterSelectField
            options={providerOptions}
            label={t('metrics.filterProvider')}
            value={draft.provider ?? FILTER_ALL}
            onChange={(value) => setDraft((current) => ({
              ...current,
              provider: isSocialProvider(value) ? value : null,
            }))}
          />
        </div>
        <PanelFooter>
          <Button type="button" variant="outline" onClick={() => setDraft(EMPTY_FILTERS)}>
            {t('metrics.clearFilters')}
          </Button>
          <Button type="button" onClick={apply}>
            {t('metrics.filtersApply')}
          </Button>
        </PanelFooter>
      </SheetContent>
    </Sheet>
  );
}

export function countActive(filters: MetricsFilterPatch): number {
  return filters.provider === null ? 0 : 1;
}

interface FilterSelectFieldProps {
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}

function FilterSelectField({ label, value, options, onChange }: FilterSelectFieldProps): React.ReactElement {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor="metrics-filter-provider">{label}</FieldLabel>
      <SelectField
        id="metrics-filter-provider"
        aria-label={label}
        value={value}
        onValueChange={onChange}
        options={[{ value: FILTER_ALL, label: t('metrics.filterAll') }, ...options]}
      />
    </div>
  );
}

interface ActiveFilter {
  key: keyof MetricsFilterPatch;
  label: string;
}

interface ActiveFilterChipsProps {
  filters: ActiveFilter[];
  onRemove: (key: keyof MetricsFilterPatch) => void;
  onClearAll: () => void;
}

export function ActiveFilterChips({ filters, onRemove, onClearAll }: ActiveFilterChipsProps): React.ReactElement {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {filters.map((filter) => (
        <Badge key={filter.key} variant="secondary" className="gap-1 py-1 pr-1 pl-2.5">
          {filter.label}
          <Button variant="ghost"
            type="button"
            aria-label={t('metrics.filtersRemoveFilter', { label: filter.label })}
            onClick={() => onRemove(filter.key)}
            className="flex size-4 items-center justify-center rounded-full hover:bg-accent"
          >
            <X className="size-3" />
          </Button>
        </Badge>
      ))}
      <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onClearAll}>
        {t('metrics.clearFilters')}
      </Button>
    </div>
  );
}
