'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function BackToPosts({ label }: { label: string }) {
  return (
    <Button asChild variant="outline" className="bg-card text-primary hover:bg-sunken hover:text-primary">
      <Link href="/posts" data-testid="scripts-back">
        <ArrowLeft className="size-4" aria-hidden />
        {label}
      </Link>
    </Button>
  );
}

