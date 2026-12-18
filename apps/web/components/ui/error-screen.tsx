"use client";

import Link from "next/link";
import { stringsForLocale } from "@/lib/i18n/error";
import type { Locale } from "@/lib/i18n/types";

export function ErrorScreen({
  error,
  reset,
  locale,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  locale: Locale;
}): React.JSX.Element {
  const strings = stringsForLocale(locale);

  return (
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
  );
}
