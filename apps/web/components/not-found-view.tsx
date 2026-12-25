'use client';

import Link from 'next/link';
import { PROVIDER_LABEL_KEYS } from '@/components/provider-icon';
import AppLogo from '@/components/ui/app-logo';
import { CopyIcon } from '@/components/motion/copy-icon';
import { DecodeText } from '@/components/motion/decode-text';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { useCopyText } from '@/lib/use-copy-text';
import { useSignedIn } from '@/components/session-gate';

const DOCS_HREF = '/api-documentation.txt';

const STEPS: ReadonlyArray<{ title: TranslationKey; body: TranslationKey }> = [
  { title: 'notFound.stepCreateTitle', body: 'notFound.stepCreateBody' },
  { title: 'notFound.stepUploadTitle', body: 'notFound.stepUploadBody' },
  { title: 'notFound.stepScheduleTitle', body: 'notFound.stepScheduleBody' },
];

export function NotFoundView({ signedIn: signedInProp }: { signedIn?: boolean }) {
  const contextSignedIn = useSignedIn();
  const signedIn = signedInProp ?? contextSignedIn;
  const { t } = useI18n();
  const { copied, failed, copy } = useCopyText();
  const prompt = t('notFound.agentPrompt');
  const networks = PUBLIC_PROVIDERS.map((provider) => t(PROVIDER_LABEL_KEYS[provider])).join(', ');

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-8 px-4 py-16 text-center">
      <div className="flex items-center gap-3">
        <AppLogo size={48} />
        <Badge variant="brand">404</Badge>
      </div>
      <h1 className="text-2xl font-semibold text-balance text-ink sm:text-3xl"><DecodeText text={t('notFound.title')} /></h1>
      <p className="max-w-xl text-sm leading-6 text-muted-text">
        {t(signedIn ? 'notFound.descriptionSignedIn' : 'notFound.description')}
      </p>
      {signedIn ? null : (
        <ol className="grid w-full grid-cols-1 gap-3 text-left md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex flex-col gap-2 rounded-xl border border-line bg-card p-4">
              <span className="flex size-7 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
                {index + 1}
              </span>
              <p className="text-sm font-semibold text-ink">{t(step.title)}</p>
              <p className="text-sm leading-5 text-muted-text">{t(step.body, { networks })}</p>
            </li>
          ))}
        </ol>
      )}
      <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
        {signedIn ? (
          <Button asChild>
            <Link href="/">{t('notFound.goToDashboard')}</Link>
          </Button>
        ) : (
          <Button asChild>
            <Link href="/login">{t('notFound.createAccount')}</Link>
          </Button>
        )}
        {signedIn ? (
          <Button asChild variant="outline">
            <a href={DOCS_HREF}>{t('notFound.viewDocs')}</a>
          </Button>
        ) : (
          <Button asChild variant="outline">
            <Link href="/landing">{t('notFound.howItWorks')}</Link>
          </Button>
        )}
      </div>
      {signedIn ? null : <p className="text-xs leading-5 text-muted-text">{t('notFound.betaNote')}</p>}
      <Card as="section" padding="sm" className="flex w-full flex-col gap-3 text-left">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-ink">{t('notFound.agentHeading')}</h2>
          <p className="text-sm leading-5 text-muted-text">{t('notFound.agentHint')}</p>
        </div>
        <pre
          data-testid="not-found-agent-prompt"
          className="overflow-auto rounded-lg bg-code p-3 font-mono text-xs leading-5 whitespace-pre-wrap text-code-text select-text"
        >{prompt}</pre>
        <div className="flex flex-col items-start gap-2">
          <Button type="button" variant="outline" onClick={() => copy(prompt)}>
            <CopyIcon copied={copied} />
            <span aria-live="polite">{copied ? t('notFound.copied') : t('notFound.copyForAgent')}</span>
          </Button>
          {failed ? (
            <InlineFieldError className="mt-0" message={t('notFound.copyFailed')} />
          ) : null}
        </div>
      </Card>
    </div>
  );
}
