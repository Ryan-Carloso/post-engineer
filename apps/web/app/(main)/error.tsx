"use client";

import { useEffect } from "react";
import Link from "next/link";
import { logClientError } from "@/lib/client-logger";
import { useI18n } from "@/lib/i18n/provider";
import { stringsForLocale } from "@/lib/i18n/error-i18n";

export default function SegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.JSX.Element {
  const { locale } = useI18n();
  const strings = stringsForLocale(locale);

  useEffect(() => {
    logClientError("React render error (segment boundary)", error, {
      digest: error.digest,
    });
  }, [error]);

  return (
    <div className="flex min-h-[50dvh] items-center justify-center p-8">
      <div className="flex flex-col items-center gap-4 text-center">
        <h1 className="text-lg font-semibold">{strings.title}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{strings.body}</p>
        {error.digest !== undefined && (
          <p className="text-xs text-muted-foreground">
            {strings.digestLabel}: <code>{error.digest}</code>
          </p>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            {strings.retry}
          </button>
          <Link
            href="/"
            className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-accent"
          >
            {strings.home}
          </Link>
        </div>
      </div>
    </div>
  );
}
