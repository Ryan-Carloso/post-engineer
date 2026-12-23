'use client';

import { useI18n } from '@/lib/i18n/provider';
import { FieldHint, FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { INPUT_CLASS } from '@/lib/ui';
import { SelectField } from '@/components/ui/select';
import { Card } from '@/components/ui/card';
import {
  SCHEDULE_MAX_AHEAD_DAYS,
  SCHEDULE_MIN_ADVANCE_HOURS,
} from '@/lib/schedule-window';
import type { ScheduleMode } from '@/lib/contracts/schedule';
import { type ComposerMode } from '@/lib/post-composer/compose';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
export function WhenField({
  mode,
  scheduleMode,
  showScheduleMode,
  publishAt,
  timezone,
  min,
  max,
  issues,
  timezones,
  disabled,
  onModeChange,
  onScheduleModeChange,
  onPublishAtChange,
  onTimezoneChange,
}: {
  mode: ComposerMode;
  scheduleMode: ScheduleMode;
  showScheduleMode: boolean;
  publishAt: string;
  timezone: string;
  min: string;
  max: string;
  issues: string[];
  timezones: readonly string[];
  disabled: boolean;
  onModeChange: (mode: ComposerMode) => void;
  onScheduleModeChange: (mode: ScheduleMode) => void;
  onPublishAtChange: (value: string) => void;
  onTimezoneChange: (timezone: string) => void;
}) {
  const { t } = useI18n();
  const zones = timezones.includes(timezone) ? timezones : [timezone, ...timezones];

  return (
    <Card as="section" data-testid="composer-when">
      <h2 className="text-xs font-medium text-ink-soft">{t('composer.whenLabel')}</h2>
      <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('composer.whenLabel')}>
        {(['asap', 'scheduled'] as const).map((option) => {
          const active = mode === option;
          return (
            <Button variant="ghost"
              key={option}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onModeChange(option)}
              className={cn(
                'h-10 rounded-xl border px-2 text-xs font-semibold whitespace-nowrap transition-colors sm:px-3 sm:text-sm',
                active
                  ? 'border-ink bg-ink text-on-ink'
                  : 'border-line bg-card text-ink hover:border-muted-text hover:bg-surface',
              )}
            >
              {option === 'asap' ? t('composer.modeAsap') : t('composer.modeScheduled')}
            </Button>
          );
        })}
      </div>

      {mode === 'scheduled' ? (
        <div className="mt-4 space-y-3">
          <div>
            <FieldLabel htmlFor="composer-publish-at">
              {t('composer.scheduleAtLabel')}
            </FieldLabel>
            <input
              id="composer-publish-at"
              type="datetime-local"
              value={publishAt}
              min={min === '' ? undefined : min}
              max={max === '' ? undefined : max}
              disabled={disabled}
              onChange={(event) => onPublishAtChange(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <FieldLabel htmlFor="composer-timezone">
              {t('composer.scheduleTimezoneLabel')}
            </FieldLabel>
            <SelectField
              id="composer-timezone"
              value={timezone}
              disabled={disabled}
              onValueChange={onTimezoneChange}
              options={zones.map((zone) => ({ value: zone, label: zone }))}
              className="mt-1.5"
            />
          </div>
          {showScheduleMode ? (
            <div>
              <p className="block text-xs font-medium text-ink-soft">{t('composer.scheduleModeLabel')}</p>
              <div className="mt-1.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('composer.scheduleModeLabel')}>
                {(['native', 'site'] as const).map((option) => {
                  const active = scheduleMode === option;
                  return (
                    <Button variant="ghost"
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={disabled}
                      onClick={() => onScheduleModeChange(option)}
                      className={cn(
                        'h-10 rounded-xl border px-2 text-xs font-semibold whitespace-nowrap transition-colors sm:px-3 sm:text-sm',
                        active
                          ? 'border-ink bg-ink text-on-ink'
                          : 'border-line bg-card text-ink hover:border-muted-text hover:bg-surface',
                      )}
                    >
                      {option === 'native' ? t('composer.scheduleModeNative') : t('composer.scheduleModeSite')}
                    </Button>
                  );
                })}
              </div>
              <FieldHint>{t('composer.scheduleModeHint')}</FieldHint>
            </div>
          ) : null}
          <FieldHint className="mt-0">
            {t('composer.scheduleWindowHint', {
              min: SCHEDULE_MIN_ADVANCE_HOURS,
              max: SCHEDULE_MAX_AHEAD_DAYS,
            })}
          </FieldHint>
          {issues.map((message) => (
            <InlineFieldError key={message} message={message} />
          ))}
        </div>
      ) : null}
    </Card>
  );
}
