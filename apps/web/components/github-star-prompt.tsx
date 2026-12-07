'use client';

import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Star } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { logClientError } from '@/lib/client-logger';
import { errorMessageOf, scrubErrorText } from '@/lib/scrub-error-text';
import { useI18n } from '@/lib/i18n/provider';
import { GITHUB_URL } from '@/lib/public-links';

export const GITHUB_STAR_SEEN_KEY = 'github-star-prompt-seen';

const subscribe = (): (() => void) => () => {};
const getServerUnseen = (): boolean => false;

function readUnseen(): boolean {
  try {
    return window.localStorage.getItem(GITHUB_STAR_SEEN_KEY) !== '1';
  } catch (error) {
    logClientError('[github-star] seen-flag read failed', scrubErrorText(errorMessageOf(error)));
    return false;
  }
}

function markSeen(): void {
  try {
    window.localStorage.setItem(GITHUB_STAR_SEEN_KEY, '1');
  } catch (error) {
    logClientError('[github-star] seen-flag write failed', scrubErrorText(errorMessageOf(error)));
  }
}

export default function GithubStarPrompt(): ReactNode {
  const { t } = useI18n();
  const unseen = useSyncExternalStore(subscribe, readUnseen, getServerUnseen);
  const [dismissed, setDismissed] = useState(false);

  const dismiss = (): void => {
    markSeen();
    setDismissed(true);
  };

  return (
    <Dialog open={unseen && !dismissed} onOpenChange={dismiss}>
      <DialogContent className="max-w-[calc(100%-2.5rem)] justify-items-center rounded-3xl border-hairline bg-card p-8 text-center sm:max-w-sm sm:rounded-3xl">
        <span className="flex size-12 items-center justify-center rounded-full bg-brand-soft">
          <Star className="size-6 text-brand" aria-hidden="true" />
        </span>
        <DialogTitle className="text-xl font-bold text-ink">{t('githubStar.title')}</DialogTitle>
        <DialogDescription className="text-sm leading-relaxed text-muted-text">
          {t('githubStar.description')}
        </DialogDescription>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          onClick={dismiss}
          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-brand px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-brand-hover"
        >
          {t('githubStar.star')}
        </a>
        <button type="button" onClick={dismiss} className="text-sm text-muted-text hover:text-ink">
          {t('githubStar.later')}
        </button>
      </DialogContent>
    </Dialog>
  );
}
