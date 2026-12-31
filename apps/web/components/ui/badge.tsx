import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-none',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80',
        secondary: 'border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80',
        destructive: 'border-transparent bg-destructive-solid text-destructive-foreground shadow hover:bg-destructive-hover',
        outline: 'text-foreground',
        success: 'border-transparent bg-success-soft text-success',
        warning: 'border-transparent bg-warning-soft text-warning',
        danger: 'border-transparent bg-destructive-soft text-destructive',
        brand: 'border-transparent bg-brand-soft text-brand',
        info: 'border-transparent bg-info-soft text-primary',
        accent: 'border-transparent bg-accent/10 text-accent',
        muted: 'border-transparent bg-sunken text-ink-soft',
        dark: 'border-line bg-code/80 text-code-foreground',
        'dark-success': 'border-line bg-code/80 text-code-success',
        'dark-warning': 'border-code-warning/30 bg-code-warning/10 text-code-warning',
        'dark-danger': 'border-transparent bg-code-danger/15 text-code-danger',
        'dark-info': 'border-transparent bg-code-info/15 text-code-info',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge };
