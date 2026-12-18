'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Star } from 'lucide-react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { PanelDescription, PanelTitle } from '@/components/ui/panel';
import { logClientError } from '@/lib/client-logger';
import { trackClientEvent } from '@/lib/client-analytics';
import { createSupabaseClient } from '@/lib/supabase/client';
import { errorMessageOf, scrubErrorText } from '@/lib/scrub-error-text';
import { useI18n } from '@/lib/i18n/provider';
import { GITHUB_URL } from '@/lib/public-links';

export const GITHUB_STAR_SEEN_KEY = 'github-star-prompt-seen';
export const GITHUB_STAR_PENDING_KEY = 'github-star-prompt-pending';
export const GITHUB_STAR_SEEN_METADATA_KEY = 'github_star_prompt_seen';

const subscribe = (): (() => void) => () => {};
const getServerPending = (): boolean => false;

function readPending(): boolean {
  try {
    if (window.localStorage.getItem(GITHUB_STAR_SEEN_KEY) === '1') return false;
  } catch (error) {
    logClientError('[github-star] seen-flag read failed', scrubErrorText(errorMessageOf(error)));
    return false;
  }
  try {
    return window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY) === '1';
  } catch (error) {
    logClientError('[github-star] pending-flag read failed', scrubErrorText(errorMessageOf(error)));
    return false;
  }
}

function markSeenLocally(): void {
  try {
    window.localStorage.setItem(GITHUB_STAR_SEEN_KEY, '1');
  } catch (error) {
    logClientError('[github-star] seen-flag write failed', scrubErrorText(errorMessageOf(error)));
  }
}

function clearPending(): void {
  try {
    window.sessionStorage.removeItem(GITHUB_STAR_PENDING_KEY);
  } catch (error) {
    logClientError('[github-star] pending-flag clear failed', scrubErrorText(errorMessageOf(error)));
  }
}

export function queueGithubStarPrompt(): void {
  try {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
  } catch (error) {
    logClientError('[github-star] pending-flag write failed', scrubErrorText(errorMessageOf(error)));
  }
}

async function markSeenOnAccount(): Promise<void> {
  const { error } = await createSupabaseClient().auth.updateUser({
    data: { [GITHUB_STAR_SEEN_METADATA_KEY]: true },
  });
  if (error !== null && error !== undefined) {
    logClientError('[github-star] account seen-flag write failed', scrubErrorText(errorMessageOf(error)));
  }
}

export default function GithubStarPrompt(): ReactNode {
  const { t } = useI18n();
  const pathname = usePathname();
  const pending = useSyncExternalStore(subscribe, readPending, getServerPending);
  const [open, setOpen] = useState(false);
  const shownRef = useRef(false);
  const actionRef = useRef(false);

  useEffect(() => {
    if (!pending || shownRef.current) return;
    let cancelled = false;
    const checkAccount = async (): Promise<void> => {
      const { data, error } = await createSupabaseClient().auth.getUser();
      if (cancelled) return;
      if (error !== null && error !== undefined) {
        logClientError('[github-star] account read failed', scrubErrorText(errorMessageOf(error)));
        return;
      }
      if (data.user === null) return;
      if (data.user.user_metadata?.[GITHUB_STAR_SEEN_METADATA_KEY] === true) {
        markSeenLocally();
        clearPending();
        return;
      }
      shownRef.current = true;
      clearPending();
      markSeenLocally();
      trackClientEvent('github_star_prompt_shown');
      setOpen(true);
      await markSeenOnAccount();
    };
    checkAccount().catch((error: unknown) => {
      logClientError('[github-star] account check failed', scrubErrorText(errorMessageOf(error)));
    });
    return () => {
      cancelled = true;
    };
  }, [pending, pathname]);

  const dismiss = (action: 'star' | 'dismissed'): void => {
    if (!actionRef.current) {
      actionRef.current = true;
      trackClientEvent('github_star_prompt_action', { action });
    }
    markSeenLocally();
    setOpen(false);
    markSeenOnAccount().catch((error: unknown) => {
      logClientError('[github-star] account seen-flag write failed', scrubErrorText(errorMessageOf(error)));
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss('dismissed');
      }}
    >
      <DialogContent className="max-w-[calc(100%-2.5rem)] justify-items-center rounded-3xl border-hairline bg-card p-8 text-center sm:max-w-sm sm:rounded-3xl">
        <span className="flex size-12 items-center justify-center rounded-full bg-brand-soft">
          <Star className="size-6 text-brand" aria-hidden="true" />
        </span>
        <PanelTitle className="text-xl font-bold text-ink">{t('githubStar.title')}</PanelTitle>
        <PanelDescription className="text-sm leading-relaxed text-muted-text">
          {t('githubStar.description')}
        </PanelDescription>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          onClick={() => dismiss('star')}
          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-brand px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-brand-hover"
        >
          {t('githubStar.star')}
        </a>
        <button
          type="button"
          onClick={() => dismiss('dismissed')}
          className="text-sm text-muted-text hover:text-ink"
        >
          {t('githubStar.later')}
        </button>
      </DialogContent>
    </Dialog>
  );
}
