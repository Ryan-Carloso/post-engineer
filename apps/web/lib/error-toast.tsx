'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { ToastStack, type ToastItem } from '@/components/motion/toast-stack';
import { getErrorSuggestions } from './errors';
import { scrubSecretValues } from './scrub-error-text';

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
      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </ErrorToastContext.Provider>
  );
}
