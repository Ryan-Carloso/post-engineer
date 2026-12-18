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
import MyPromptsSection from './components/my-prompts-section';
import WhyMcpSection from './components/why-mcp-section';
import RoleSetupSection from './components/role-setup-section';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { RecipesSkeleton } from './recipes-skeleton';

const SETUP_HIGHLIGHT_MS = 2500;

export default function RecipesPage() {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const [keyCreations, setKeyCreations] = useState(0);
  const [promptCopied, setPromptCopied] = useState(false);
  const [highlightSetup, setHighlightSetup] = useState(false);
  const setupRef = useRef<HTMLElement>(null);
  const markPromptCopied = useCallback(() => setPromptCopied(true), []);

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
    <BoneyardSkeleton name="recipes" loading={false} fallback={<RecipesSkeleton />}>
      <div className="mx-auto flex w-full max-w-375 flex-col gap-8 lg:gap-10">
        <PageHeader variant="dark" icon={<ComposeIcon />} title={t('recipes.title')} description={t('recipes.subtitle')} />
        <WhyMcpSection />
        <HubStep number={1} title={t('recipes.stepKeyTitle')} hint={t('recipes.stepKeyHint')}>
          {signedIn ? (
            <ApiKeysSection onKeyCreated={() => setKeyCreations((count) => count + 1)} />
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
          <McpDocsSection onPromptCopied={markPromptCopied} />
        </HubStep>
        <p className="text-sm leading-relaxed text-ink-soft">{t('recipes.agentFindsPrompts')}</p>
        {signedIn ? (
          <HubStep
            number={3}
            title={t('userPrompts.stepTitle')}
            hint={t('userPrompts.stepHint')}
            dimmed={!promptCopied}
          >
            <MyPromptsSection />
          </HubStep>
        ) : null}
        {signedIn ? <RoleSetupSection /> : null}
      </div>
    </BoneyardSkeleton>
  );
}
