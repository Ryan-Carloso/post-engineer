'use client';

import { useEffect, useState } from 'react';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { I18nProvider } from '@/lib/i18n/provider';
import { ErrorToastProvider } from '@/lib/error-toast';
import { initClientPosthog } from '@/lib/posthog-client';
import { shouldRetryQuery } from '@/lib/query-retry';
import { handleSessionExpiredError } from '@/lib/session-expiry';

interface ProvidersProps {
  children: React.ReactNode;
}

export default function Providers({ children }: ProvidersProps) {
  useEffect(() => {
    initClientPosthog();
  }, []);
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: handleSessionExpiredError }),
        mutationCache: new MutationCache({ onError: handleSessionExpiredError }),
        defaultOptions: {
          queries: {
            retry: shouldRetryQuery,
            refetchOnWindowFocus: false,
            staleTime: 60_000,
          },
        },
      })
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem storageKey="theme" disableTransitionOnChange>
      <I18nProvider>
        <ErrorToastProvider>
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        </ErrorToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
