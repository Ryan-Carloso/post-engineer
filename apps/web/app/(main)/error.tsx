'use client';

import { useI18n } from '@/lib/i18n/provider';
import { ErrorScreen } from '@/components/ui/error-screen';

export default function SegmentError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.JSX.Element {
  const { locale } = useI18n();
  return <ErrorScreen {...props} locale={locale} boundary="segment" className="min-h-[50dvh]" />;
}
