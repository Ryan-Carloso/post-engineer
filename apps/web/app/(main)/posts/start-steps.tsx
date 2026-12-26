'use client';

import Link from 'next/link';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { NEW_POST_HREF } from './new-post-href';

export interface StartProgress {
  network: boolean;
  persona: boolean;
  agent: boolean;
}

const STEPS: readonly {
  id: keyof StartProgress;
  href: string;
  title: TranslationKey;
  hint: TranslationKey;
  action: TranslationKey;
}[] = [
  { id: 'network', href: '/personas#networks', title: 'home.startNetworkTitle', hint: 'home.startNetworkHint', action: 'home.startNetworkAction' },
  { id: 'persona', href: '/persona', title: 'home.startPersonaTitle', hint: 'home.startPersonaHint', action: 'home.startPersonaAction' },
  { id: 'agent', href: '/recipes', title: 'home.startAgentTitle', hint: 'home.startAgentHint', action: 'home.startAgentAction' },
];

export function StartSteps({ progress }: { progress: StartProgress }) {
  const { t } = useI18n();
  const current = STEPS.find((step) => !progress[step.id]);
  return (
    <div data-testid="start-steps">
      <Card as="section" padding="none">
        <ol className="motion-stagger divide-y divide-hairline">
          {STEPS.map((step, index) => {
            const done = progress[step.id];
            return (
              <li key={step.id} data-done={done} className="flex items-center gap-4 p-5 sm:p-6">
                <span
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-full text-base font-semibold',
                    done ? 'bg-success-soft text-success' : 'bg-sunken text-ink',
                  )}
                >
                  {done ? <Check aria-hidden className="size-5" /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className={cn('text-lg font-semibold tracking-tight', done ? 'text-muted-text' : 'text-ink')}>{t(step.title)}</h2>
                  {!done && <p className="mt-0.5 text-sm text-muted-text">{t(step.hint)}</p>}
                </div>
                {done ? (
                  <span className="text-sm font-medium text-success">{t('home.startDone')}</span>
                ) : (
                  <Button asChild size="sm" variant={step === current ? 'default' : 'outline'}>
                    <Link href={step.href}>{t(step.action)}</Link>
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      </Card>
      {progress.network && progress.persona && (
        <Button asChild className="mt-6 w-full sm:w-auto"><Link href={NEW_POST_HREF}>{t('home.startPost')}</Link></Button>
      )}
    </div>
  );
}
