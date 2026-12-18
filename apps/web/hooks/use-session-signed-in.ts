"use client";

import { useEffect, useRef, useState } from "react";
import { createSupabaseClient } from "@/lib/supabase/client";

export function useSessionSignedIn(
  onError?: (error: unknown, thrown: boolean) => void,
): boolean {
  const [signedIn, setSignedIn] = useState(false);
  const reporter = useRef(onError);
  reporter.current = onError;

  useEffect(() => {
    let cancelled = false;
    const loadSession = async (): Promise<void> => {
      try {
        const { data, error } = await createSupabaseClient().auth.getClaims();
        if (cancelled) return;
        if (error !== null && error.name !== "AuthSessionMissingError") {
          reporter.current?.(error, false);
        }
        const subject: unknown = data?.claims.sub;
        setSignedIn(error === null && typeof subject === "string" && subject.length > 0);
      } catch (error: unknown) {
        if (!cancelled) reporter.current?.(error, true);
      }
    };
    void loadSession();
    return () => {
      cancelled = true;
    };
  }, []);

  return signedIn;
}
