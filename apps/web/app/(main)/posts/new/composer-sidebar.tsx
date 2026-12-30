'use client';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import type { ComposerDraft, ComposerIssue, ComposerMode } from '@/lib/post-composer/compose';
import { MissingIssuesHint } from './submit-readiness';
import { WhenField } from './when-field';

export type ComposerSubmitStatus =
  | { kind: 'idle' }
  | { kind: 'uploading'; percent: number }
  | { kind: 'publishing' }
  | { kind: 'done' };

interface ComposerSidebarProps {
  draft: ComposerDraft;
  bounds: { min: string; max: string };
  scheduleIssues: string[];
  timezones: readonly string[];
  busy: boolean;
  failure: 'upload' | 'publish' | null;
  status: ComposerSubmitStatus;
  missingIssues: ComposerIssue[];
  onModeChange: (mode: ComposerMode) => void;
  onPublishAtChange: (publishAt: string) => void;
  onTimezoneChange: (timezone: string) => void;
}

export function ComposerSidebar({
  draft,
  bounds,
  scheduleIssues,
  timezones,
  busy,
  failure,
  status,
  missingIssues,
  onModeChange,
  onPublishAtChange,
  onTimezoneChange,
}: ComposerSidebarProps) {
  const { t } = useI18n();
  const submitLabel = submitLabelFor(t, status, draft.mode);
  return (
    <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-6">
      <WhenField
        mode={draft.mode}
        publishAt={draft.publishAt}
        timezone={draft.timezone}
        min={bounds.min}
        max={bounds.max}
        issues={scheduleIssues}
        timezones={timezones}
        disabled={busy}
        onModeChange={onModeChange}
        onPublishAtChange={onPublishAtChange}
        onTimezoneChange={onTimezoneChange}
      />

      {failure !== null ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/25 bg-destructive-soft px-3 py-2.5"
          data-testid="composer-error"
        >
          <p className="text-sm font-semibold text-destructive">{t('composer.errorTitle')}</p>
          <p className="mt-1 text-xs text-destructive">
            {failure === 'upload' ? t('composer.errorUpload') : t('composer.errorPublish')}
          </p>
        </div>
      ) : null}

      <div>
        <Button
          type="submit"
          size="lg"
          disabled={busy || missingIssues.length > 0}
          aria-describedby={missingIssues.length > 0 ? 'composer-submit-hint' : undefined}
          className="w-full"
          data-testid="composer-submit"
        >
          {submitLabel}
        </Button>
        <MissingIssuesHint issues={missingIssues} />
      </div>
    </aside>
  );
}

function submitLabelFor(
  t: ReturnType<typeof useI18n>['t'],
  status: ComposerSubmitStatus,
  mode: ComposerMode,
): string {
  if (status.kind === 'uploading') return t('composer.uploading', { percent: status.percent });
  if (status.kind === 'publishing') return t('composer.publishing');
  return mode === 'asap' ? t('composer.submitAsap') : t('composer.submitScheduled');
}
