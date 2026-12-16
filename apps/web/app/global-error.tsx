"use client";

import { useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { logClientError } from "@/lib/client-logger";
import { stringsForLocale } from "@/lib/i18n/error-i18n";
import type { Locale } from "@/lib/i18n/types";
import { DEFAULT_LOCALE, STORAGE_KEY } from "@/lib/i18n/types";

let cachedLocale: Locale | null = null;

function readLocale(): Locale {
  if (cachedLocale !== null) return cachedLocale;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === "pt" || stored === "en") {
    cachedLocale = stored;
  } else if (window.navigator.language.toLowerCase().startsWith("en")) {
    cachedLocale = "en";
  } else {
    cachedLocale = DEFAULT_LOCALE;
  }
  return cachedLocale;
}

const subscribe = (): (() => void) => () => undefined;

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.JSX.Element {
  const locale = useSyncExternalStore(subscribe, readLocale, () => DEFAULT_LOCALE);
  const strings = stringsForLocale(locale);

  useEffect(() => {
    logClientError("React render error (global-error boundary)", error, {
      digest: error.digest,
    });
  }, [error]);

  return (
    <html lang={locale === "pt" ? "pt-BR" : "en"}>
      <body className="flex min-h-dvh items-center justify-center p-8">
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
      </body>
    </html>
  );
}
