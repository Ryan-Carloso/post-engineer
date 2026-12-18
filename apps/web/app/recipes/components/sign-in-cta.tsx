import Link from 'next/link';
import { KeyIcon } from '@/lib/ui';
import { Card } from '@/components/ui/card';

const SIGN_IN_HREF = '/login?next=/recipes';

export default function SignInCta({
  label,
  hint,
}: {
  label: string;
  hint: string;
}): React.ReactElement {
  return (
    <Card padding="lg" className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3.5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-hairline bg-card shadow-[0_4px_12px_rgba(16,23,40,0.06)]">
          <KeyIcon />
        </span>
        <p className="text-sm leading-6 text-ink-soft">{hint}</p>
      </div>
      <Link
        href={SIGN_IN_HREF}
        data-testid="recipes-sign-in-cta"
        className="shrink-0 self-start rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-on-ink transition-colors hover:bg-ink-soft sm:self-auto"
      >
        {label}
      </Link>
    </Card>
  );
}
