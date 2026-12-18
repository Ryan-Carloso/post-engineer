'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';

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
    <Badge variant="dark-success" data-testid="pipeline-save-status" className="gap-1.5">
      <span aria-hidden className="size-1.5 rounded-full bg-[#22c55e]" />
      <span>{label(seconds)}</span>
    </Badge>
  );
}
