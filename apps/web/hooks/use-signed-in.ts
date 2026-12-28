'use client';

import { useEffect, useState } from 'react';
import { logClientError } from '@/lib/client-logger';
import { createSupabaseClient } from '@/lib/supabase/client';

export function useSignedIn(): boolean {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    const check = async (): Promise<void> => {
      try {
        const supabase = createSupabaseClient();
        const { data, error } = await supabase.auth.getSession();
        if (cancelled) return;
        if (error === null) setSignedIn(data.session !== null);
        const subscription = supabase.auth.onAuthStateChange((_event, session) => {
          if (!cancelled) setSignedIn(session !== null);
        });
        if (cancelled) {
          subscription.data.subscription.unsubscribe();
          return;
        }
        unsubscribe = () => subscription.data.subscription.unsubscribe();
      } catch {
        logClientError('signed-in state check failed');
      }
    };
    void check();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  return signedIn;
}
