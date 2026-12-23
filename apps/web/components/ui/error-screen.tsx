'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { logClientError } from '@/lib/client-logger';
import { stringsForLocale } from '@/lib/i18n/error';
import type { Locale } from '@/lib/i18n/types';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

const LOG_MESSAGES = {
  global: 'React render error (global-error boundary)',
  segment: 'React render error (segment boundary)',
} as const;

export function ErrorScreen({
  error,
  reset,
  locale,
  boundary,
  className,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  locale: Locale;
  boundary: keyof typeof LOG_MESSAGES;
  className?: string;
}) {
  const strings = stringsForLocale(locale);

  useEffect(() => {
    logClientError(LOG_MESSAGES[boundary], error, { digest: error.digest });
  }, [boundary, error]);

  return (
    <div className={cn('flex items-center justify-center p-8', className)}>
      <div className="flex flex-col items-center gap-4 text-center">
        <h1 className="text-lg font-semibold">{strings.title}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{strings.body}</p>
        {error.digest !== undefined && (
          <p className="text-xs text-muted-foreground">
            {strings.digestLabel}: <code>{error.digest}</code>
          </p>
        )}
        <div className="flex items-center gap-3">
          <Button variant="ghost"
            type="button"
            onClick={reset}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            {strings.retry}
          </Button>
          <Link href="/" className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-accent">
            {strings.home}
          </Link>
        </div>
      </div>
    </div>
  );
}
