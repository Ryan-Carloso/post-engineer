"use client";

import { useEffect } from "react";
import { ErrorScreen } from "@/components/ui/error-screen";
import { logClientError } from "@/lib/client-logger";
import { useI18n } from "@/lib/i18n/provider";

export default function SegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.JSX.Element {
  const { locale } = useI18n();

  useEffect(() => {
    logClientError("React render error (segment boundary)", error, {
      digest: error.digest,
    });
  }, [error]);

  return (
    <div className="flex min-h-[50dvh] items-center justify-center p-8">
      <ErrorScreen error={error} reset={reset} locale={locale} />
    </div>
  );
}
