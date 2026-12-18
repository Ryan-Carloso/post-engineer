import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80',
        secondary: 'border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80',
        destructive: 'border-transparent bg-destructive text-destructive-foreground shadow hover:bg-destructive/80',
        outline: 'text-foreground',
        success: 'border-transparent bg-success-soft text-success',
        warning: 'border-transparent bg-warning-soft text-warning',
        danger: 'border-transparent bg-destructive-soft text-destructive',
        brand: 'border-transparent bg-brand-soft text-brand',
        info: 'border-transparent bg-info-soft text-primary',
        accent: 'border-transparent bg-accent/10 text-accent',
        muted: 'border-transparent bg-sunken text-ink-soft',
        dark: 'border-[#2a3850] bg-[#0c1122]/80 text-[#dbe4f6]',
        'dark-success': 'border-[#2a3850] bg-[#0c1122]/80 text-[#6ee7aa]',
        'dark-warning': 'border-[rgba(234,179,8,0.3)] bg-[rgba(234,179,8,0.1)] text-[#f5d489]',
        'dark-danger': 'border-transparent bg-[#f87171]/15 text-[#f87171]',
        'dark-info': 'border-transparent bg-[#60a5fa]/15 text-[#8cb4ff]',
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
