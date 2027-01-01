'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { Button } from '@/components/ui/button';

interface BloggerBlogOption {
  blogId: string;
  blogName: string;
  blogUrl: string;
  customDomain: string | null;
  profilePictureUrl: string | null;
}

type PageState = 'loading' | 'ready' | 'expired' | 'error' | 'done';

function errorKeyFor(code: unknown): TranslationKey {
  if (code === 'BLOGGER_BLOG_SELECTION_EXPIRED') return 'accounts.bloggerSelectExpired';
  if (code === 'BLOGGER_BLOG_NOT_AVAILABLE') return 'accounts.bloggerSelectBlogUnavailable';
  return 'accounts.bloggerSelectFailed';
}

function finishPopup(payload: Record<string, unknown>, flow: string | null): void {
  const opener = window.opener as Window | null;
  if (opener) opener.postMessage(payload, window.location.origin);
  try {
    window.localStorage.setItem(
      'post-engineer.oauth-popup-result',
      JSON.stringify({ at: Date.now(), flowId: flow, payload }),
    );
  } catch (error) {
    console.warn('[blogger-connect] failed to persist popup result', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
  window.close();
}

function BloggerBlogSelector(): ReactNode {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const state = searchParams.get('state');
  const flow = searchParams.get('flow');
  const missingState = state === null || state.trim() === '';
  const [pageState, setPageState] = useState<PageState>('loading');
  const [blogs, setBlogs] = useState<BloggerBlogOption[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<TranslationKey>('accounts.bloggerSelectFailed');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (state === null || state.trim() === '') return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const response = await fetch(`/api/blogger-connect/blogs?state=${encodeURIComponent(state)}`);
        const data: { success?: boolean; blogs?: BloggerBlogOption[]; code?: string } = await response.json();
        if (cancelled) return;
        if (!response.ok || !data.success || !Array.isArray(data.blogs) || data.blogs.length === 0) {
          setErrorKey(response.status === 410 ? 'accounts.bloggerSelectExpired' : errorKeyFor(data.code));
          setPageState(response.status === 410 ? 'expired' : 'error');
          return;
        }
        setBlogs(data.blogs);
        setSelected(data.blogs[0].blogId);
        setPageState('ready');
      } catch {
        if (!cancelled) {
          setErrorKey('accounts.bloggerSelectFailed');
          setPageState('error');
        }
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [state]);

  const confirm = useCallback(async () => {
    if (state === null || selected === null || submitting) return;
    setSubmitting(true);
    try {
      const response = await fetch('/api/blogger-connect/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, blogId: selected }),
      });
      const data: { success?: boolean; account?: unknown; code?: string } = await response.json();
      if (!response.ok || !data.success) {
        setErrorKey(errorKeyFor(data.code));
        setPageState(response.status === 410 ? 'expired' : 'error');
        return;
      }
      finishPopup({ type: 'blogger-oauth-success', account: data.account }, flow);
      setPageState('done');
    } catch {
      setErrorKey('accounts.bloggerSelectFailed');
      setPageState('error');
    } finally {
      setSubmitting(false);
    }
  }, [flow, selected, state, submitting]);

  if (missingState || pageState === 'expired') {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-destructive">{t('accounts.bloggerSelectExpired')}</p>
        <Link href="/accounts" className="text-sm font-semibold underline">{t('accounts.bloggerSelectReconnect')}</Link>
      </div>
    );
  }
  if (pageState === 'loading') {
    return <p role="status" className="text-muted-text">{t('accounts.bloggerSelectLoading')}</p>;
  }
  if (pageState === 'error') {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-destructive">{t(errorKey)}</p>
        <Link href="/accounts" className="text-sm font-semibold underline">{t('accounts.bloggerSelectReconnect')}</Link>
        <Button variant="ghost" type="button" onClick={() => window.close()} className="self-start rounded-lg border border-line px-3 py-2 text-sm">
          {t('accounts.bloggerSelectClose')}
        </Button>
      </div>
    );
  }
  if (pageState === 'done') {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-success">{t('accounts.bloggerSelectConnected')}</p>
        <Button variant="ghost" type="button" onClick={() => window.close()} className="self-start rounded-lg border border-line px-3 py-2 text-sm">
          {t('accounts.bloggerSelectClose')}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-text">{t('accounts.bloggerSelectHint')}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">{t('accounts.bloggerSelectTitle')}</legend>
        {blogs.map((blog) => (
          <label
            key={blog.blogId}
            className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-3 hover:border-muted-text"
          >
            <input
              type="radio"
              name="blogger-blog"
              value={blog.blogId}
              checked={selected === blog.blogId}
              onChange={() => setSelected(blog.blogId)}
            />
            {blog.profilePictureUrl ? (
              <Image src={blog.profilePictureUrl} alt={blog.blogName} width={40} height={40} unoptimized className="size-10 rounded-full object-cover" />
            ) : null}
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold">{blog.blogName}</span>
              <span className="truncate text-xs text-muted-text">
                {blog.customDomain ?? blog.blogUrl}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <Button variant="ghost"
        type="button"
        disabled={selected === null || submitting}
        onClick={() => void confirm()}
        className="self-start rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink disabled:opacity-50"
      >
        {submitting ? t('accounts.bloggerSelectConnecting') : t('accounts.bloggerSelectConfirm')}
      </Button>
    </div>
  );
}

export default function BloggerConnectPage(): ReactNode {
  const { t } = useI18n();
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 p-6">
      <h1 className="text-xl font-bold">{t('accounts.bloggerConnectTitle')}</h1>
      <p className="text-sm text-muted-text">{t('accounts.bloggerConnectHint')}</p>
      <Suspense fallback={<p role="status" className="text-muted-text">{t('accounts.bloggerSelectLoading')}</p>}>
        <BloggerBlogSelector />
      </Suspense>
    </main>
  );
}
