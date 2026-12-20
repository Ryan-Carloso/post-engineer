'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import ApiKeysSection from '@/components/ui/api-keys-section';
import McpDocsSection from '@/components/ui/mcp-docs-section';
import { useSignedIn } from '@/components/session-gate';
import { PageHeader } from '@/components/ui/page-header';
import { ComposeIcon } from '@/lib/ui';
import HubStep from './components/hub-step';
import SignInCta from './components/sign-in-cta';

const SETUP_HIGHLIGHT_MS = 2500;

export default function RecipesPage() {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const [keyCreations, setKeyCreations] = useState(0);
  const [highlightSetup, setHighlightSetup] = useState(false);
  const setupRef = useRef<HTMLElement>(null);

  const onKeyCreated = useCallback(() => {
    setKeyCreations((count) => count + 1);
  }, []);

  const [prevKeyCreations, setPrevKeyCreations] = useState(0);
  if (prevKeyCreations !== keyCreations) {
    setPrevKeyCreations(keyCreations);
    setHighlightSetup(true);
  }

  useEffect(() => {
    if (keyCreations === 0) return;
    const target = setupRef.current;
    if (target !== null && typeof target.scrollIntoView === 'function') {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }
    const timer = setTimeout(() => setHighlightSetup(false), SETUP_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [keyCreations]);

  return (
    <div className="mx-auto flex w-full max-w-375 flex-col gap-8 lg:gap-10">
      <PageHeader variant="dark" icon={<ComposeIcon />} title={t('recipes.title')} description={t('recipes.subtitle')} />
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 lg:gap-10">
        <HubStep number={1} title={t('recipes.stepKeyTitle')} hint={t('recipes.stepKeyHint')}>
          {signedIn ? (
            <ApiKeysSection onKeyCreated={onKeyCreated} />
          ) : (
            <SignInCta label={t('recipes.signInCta')} hint={t('recipes.signInHint')} />
          )}
        </HubStep>
        <HubStep
          number={2}
          title={t('recipes.stepSetupTitle')}
          hint={t('recipes.stepSetupHint')}
          sectionRef={setupRef}
          highlighted={highlightSetup}
        >
          <McpDocsSection />
        </HubStep>
      </div>
    </div>
  );
}
