'use client';

import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { InlineFieldError, SectionDivider } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { useI18n } from '@/lib/i18n/provider';

export function PersonaSectionShell({
  testId,
  errorField,
  sectionLabel,
  title,
  note,
  headerExtra = null,
  saveFirstText = null,
  loadingText = null,
  loadErrorText = null,
  isError,
  isFetching,
  onRetry,
  showContent,
  children,
}: {
  testId: string;
  errorField: string;
  sectionLabel: string;
  title: string;
  note: string;
  headerExtra?: ReactNode;
  saveFirstText?: string | null;
  loadingText?: string | null;
  loadErrorText?: string | null;
  isError: boolean;
  isFetching: boolean;
  onRetry: () => void;
  showContent: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Card as="section" data-error-field={errorField} data-testid={testId}>
      <SectionDivider label={sectionLabel} />
      <div className="mt-4 space-y-4">
        <SectionHeader title={title} description={note}>
          {headerExtra}
        </SectionHeader>
        {saveFirstText !== null ? (
          <p className="text-sm text-muted-text" data-testid={`${testId}-save-first`}>{saveFirstText}</p>
        ) : null}
        {loadingText !== null ? <p className="text-sm text-muted-text">{loadingText}</p> : null}
        {isError && loadErrorText !== null ? (
          <div>
            <InlineFieldError message={loadErrorText} />
            <button
              type="button"
              onClick={onRetry}
              disabled={isFetching}
              className="mt-2 text-sm font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-60"
            >
              {t('persona.tryAgain')}
            </button>
          </div>
        ) : null}
        {showContent ? children : null}
      </div>
    </Card>
  );
}
