import type { ReactNode } from 'react';

export function LandingEyebrow({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex rounded-full bg-brand-soft px-4 py-1.5 text-xs font-semibold tracking-wide text-destructive uppercase">
      {children}
    </span>
  );
}

export function LandingSectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      {eyebrow !== undefined && <LandingEyebrow>{eyebrow}</LandingEyebrow>}
      <h2 className="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{title}</h2>
      {description !== undefined && <p className="max-w-xl text-muted-text">{description}</p>}
    </div>
  );
}
