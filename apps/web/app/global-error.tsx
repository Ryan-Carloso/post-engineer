"use client";

import { useEffect, useSyncExternalStore } from "react";
import { ErrorScreen } from "@/components/ui/error-screen";
import { logClientError } from "@/lib/client-logger";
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

  useEffect(() => {
    logClientError("React render error (global-error boundary)", error, {
      digest: error.digest,
    });
  }, [error]);

  return (
    <html lang={locale === "pt" ? "pt-BR" : "en"}>
      <body className="flex min-h-dvh items-center justify-center p-8">
        <ErrorScreen error={error} reset={reset} locale={locale} />
      </body>
    </html>
  );
}
