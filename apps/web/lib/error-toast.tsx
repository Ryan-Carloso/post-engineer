'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { getErrorSuggestions } from './errors';
import { useI18n } from './i18n/provider';
import { scrubSecretValues } from './scrub-error-text';

interface ToastItem {
  id: number;
  message: string;
  suggestions: string[];
}

export interface ErrorToastApi {
  notify: (error: unknown) => void;
}

const ErrorToastContext = createContext<ErrorToastApi | null>(null);
const NOOP_API: ErrorToastApi = { notify: () => undefined };
const GENERIC_SUGGESTIONS = new Set(['An unknown error occurred', 'Try again or contact support']);
const TOAST_MS = 6_000;
const MAX_TOASTS = 3;

export function useErrorToast(): ErrorToastApi {
  return useContext(ErrorToastContext) ?? NOOP_API;
}

export function ErrorToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (error: unknown) => {
      const message = scrubSecretValues(error instanceof Error ? error.message : String(error));
      const suggestions =
        error instanceof Error ? getErrorSuggestions(error).filter((suggestion) => !GENERIC_SUGGESTIONS.has(suggestion)) : [];
      nextId.current += 1;
      const id = nextId.current;
      setToasts((previous) => [...previous.slice(-(MAX_TOASTS - 1)), { id, message, suggestions }]);
      setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const api = useMemo<ErrorToastApi>(() => ({ notify }), [notify]);

  return (
    <ErrorToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="alert"
            className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border border-line bg-card px-4 py-3 shadow-lg"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-destructive">{toast.message}</p>
              {toast.suggestions.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-xs text-ink-soft">
                  {toast.suggestions.slice(0, 2).map((suggestion) => (
                    <li key={suggestion}>{suggestion}</li>
                  ))}
                </ul>
              )}
            </div>
            <button
              type="button"
              aria-label={t('posts.toastDismiss')}
              onClick={() => dismiss(toast.id)}
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ErrorToastContext.Provider>
  );
}
