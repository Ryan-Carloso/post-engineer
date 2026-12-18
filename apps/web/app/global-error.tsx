"use client";

import { useSyncExternalStore } from "react";
import { ErrorScreen } from "@/components/ui/error-screen";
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

export default function GlobalError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.JSX.Element {
  const locale = useSyncExternalStore(subscribe, readLocale, () => DEFAULT_LOCALE);
  return (
    <html lang={locale === "pt" ? "pt-BR" : "en"}>
      <body>
        <ErrorScreen {...props} locale={locale} boundary="global" className="min-h-dvh" />
      </body>
    </html>
  );
}
