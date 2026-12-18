import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export type PageHeaderVariant = 'plain' | 'dark' | 'accent' | 'simple';

const PLAIN_ROOT = 'flex flex-wrap items-start justify-between gap-x-4 gap-y-3';
const PLAIN_TITLE = 'text-[26px] leading-tight font-semibold tracking-[-0.025em] text-primary';
const PLAIN_DESCRIPTION = 'mt-1.5 max-w-2xl text-sm leading-snug text-muted-foreground';
const DARK_ROOT = 'flex items-center gap-4 py-1 lg:py-2';
const DARK_TILE =
  'flex size-12 shrink-0 items-center justify-center rounded-2xl bg-code text-code-foreground shadow-[0_8px_18px_rgba(16,23,40,0.14)] [&>svg]:size-6';
const DARK_TITLE = 'text-2xl font-bold tracking-[-0.035em] text-ink';
const DARK_DESCRIPTION = 'mt-0.5 text-sm text-muted-text lg:text-base';
const ACCENT_ROOT = 'flex items-center gap-3';
const ACCENT_TILE = 'flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-on-ink';
const ACCENT_TITLE = 'text-xl font-semibold tracking-tight text-ink';
const ACCENT_DESCRIPTION = 'text-sm text-muted-text';
const SIMPLE_ROOT = 'mb-6';
const SIMPLE_TITLE = 'text-2xl font-bold tracking-[-0.02em] text-ink';
const SIMPLE_DESCRIPTION = 'mt-1 text-[15px] text-muted-text';

const VARIANT_CLASSES: Record<PageHeaderVariant, { root: string; tile: string | null; title: string; description: string }> = {
  plain: { root: PLAIN_ROOT, tile: null, title: PLAIN_TITLE, description: PLAIN_DESCRIPTION },
  dark: { root: DARK_ROOT, tile: DARK_TILE, title: DARK_TITLE, description: DARK_DESCRIPTION },
  accent: { root: ACCENT_ROOT, tile: ACCENT_TILE, title: ACCENT_TITLE, description: ACCENT_DESCRIPTION },
  simple: { root: SIMPLE_ROOT, tile: null, title: SIMPLE_TITLE, description: SIMPLE_DESCRIPTION },
};

export function PageHeader({
  title,
  description,
  actions,
  icon,
  variant = 'plain',
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  icon?: ReactNode;
  variant?: PageHeaderVariant;
  className?: string;
}) {
  const classes = VARIANT_CLASSES[variant];
  const wrapClass = variant === 'dark' && actions !== undefined ? 'flex-wrap' : undefined;
  const rootClass = cn(classes.root, wrapClass, className);
  const tile = icon !== undefined && classes.tile !== null ? <span className={classes.tile}>{icon}</span> : null;
  const darkActionsTextClass = variant === 'dark' && actions !== undefined ? 'min-w-0 flex-1' : undefined;
  const plainTextClass = variant === 'plain' || variant === 'dark' ? 'min-w-0' : undefined;
  const textClass = darkActionsTextClass ?? plainTextClass;
  const descriptionNode =
    description !== undefined ? <p className={classes.description}>{description}</p> : null;
  const actionsNode =
    actions === undefined ? null : variant === 'plain' ? (
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    ) : (
      actions
    );
  const content = (
    <>
      {tile}
      <div className={textClass}>
        <h1 className={classes.title}>{title}</h1>
        {descriptionNode}
      </div>
      {actionsNode}
    </>
  );
  if (variant === 'dark') return <header className={rootClass}>{content}</header>;
  return <div className={rootClass}>{content}</div>;
}
