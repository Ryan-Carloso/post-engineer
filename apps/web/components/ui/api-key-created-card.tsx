'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useCopyText } from '@/lib/use-copy-text';
import { CopyIcon } from '@/components/motion/copy-icon';
import { DecodeText } from '@/components/motion/decode-text';
import { Button } from '@/components/ui/button';
import { CheckIcon } from '@/lib/ui';
import { PanelDescription, PanelHeader, PanelTitle } from '@/components/ui/panel';

export default function ApiKeyCreatedCard({
  name,
  secret,
  onDone,
  onCreateAnother,
}: {
  name: string;
  secret: string;
  onDone: () => void;
  onCreateAnother: () => void;
}): ReactNode {
  const { t } = useI18n();
  const { copied, copy } = useCopyText();

  return (
    <div data-testid="api-key-created-banner" className="flex flex-col gap-5">
      <PanelHeader>
        <div className="flex size-10 items-center justify-center rounded-full bg-success-soft text-success">
          <CheckIcon />
        </div>
        <PanelTitle><DecodeText text={t('apiKeys.keyCreatedTitle')} /></PanelTitle>
        <PanelDescription>{t('apiKeys.keyCreatedSubtitle', { name })}</PanelDescription>
      </PanelHeader>
      <div>
        <p className="mb-2 text-sm font-medium text-ink">{t('apiKeys.yourKey')}</p>
        <input
          type="text"
          readOnly
          aria-label={t('apiKeys.yourKey')}
          data-testid="raw-api-key-value"
          value={secret}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full rounded-lg border border-line bg-surface p-3 font-mono text-sm break-all text-ink select-all"
        />
      </div>
      <p className="text-sm text-muted-text">{t('apiKeys.warningCopyOnce')}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Button type="button" data-testid="copy-api-key-btn" onClick={() => copy(secret)} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink">
          <CopyIcon copied={copied} />
          {copied ? t('apiKeys.copied') : t('apiKeys.copyKey')}
        </Button>
        <Button type="button" data-testid="api-key-done-btn" variant="ghost" onClick={onDone} className="rounded-lg px-4 py-2 text-sm font-semibold text-ink">
          {t('apiKeys.done')}
        </Button>
      </div>
      <button type="button" data-testid="create-another-key-btn" onClick={onCreateAnother} className="self-start text-sm font-medium text-muted-text underline-offset-4 hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none">
        {t('apiKeys.createAnother')}
      </button>
    </div>
  );
}
