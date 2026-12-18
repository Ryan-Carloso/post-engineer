'use client';

import { Check } from 'lucide-react';

export const PublishedSuccess = () => (
  <span
    data-testid="published-success"
    aria-hidden
    className="published-success pointer-events-none absolute inset-0 motion-reduce:animate-none"
  >
    <span className="published-success-ring absolute inset-0 rounded-full border-2 border-green-400" />
    <span className="published-success-check absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-green-500 text-black shadow">
      <Check className="size-3.5" strokeWidth={3.5} />
    </span>
    {['-left-2 top-0 bg-green-400', 'left-1/4 -top-3 bg-amber-300', 'right-1/4 -top-3 bg-sky-400', '-right-3 bottom-0 bg-violet-400', 'left-1/2 -bottom-3 bg-green-300'].map((position) => (
      <span key={position} className={`published-success-dot absolute size-1.5 rounded-full ${position}`} />
    ))}
  </span>
);
