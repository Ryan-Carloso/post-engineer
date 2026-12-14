'use client';

import { useEffect, useState } from 'react';

function secondsSince(from: number): number {
  const elapsed = Math.floor((Date.now() - from) / 1000);
  return elapsed > 0 ? elapsed : 0;
}

export function PipelineSavedChip({ savedAt, label }: { savedAt: number; label: (seconds: number) => string }) {
  const [seconds, setSeconds] = useState(() => secondsSince(savedAt));

  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(secondsSince(savedAt)), 1000);
    return () => window.clearInterval(timer);
  }, [savedAt]);

  return (
    <span
      data-testid="pipeline-save-status"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#2a3850] bg-[#0c1122]/80 px-2.5 py-1 text-[10px] text-[#6ee7aa]"
    >
      <span aria-hidden className="size-1.5 rounded-full bg-[#22c55e]" />
      <span>{label(seconds)}</span>
    </span>
  );
}
