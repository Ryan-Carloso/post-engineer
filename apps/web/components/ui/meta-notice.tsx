import { Note } from '@/components/ui/note';
import { whatsappUrl } from '@/lib/public-links';

interface MetaNoticeProps {
  title?: string;
  message: string;
  linkLabel?: string;
  testId?: string;
}

export function MetaNotice({ title, message, linkLabel = 'WhatsApp', testId }: MetaNoticeProps) {
  return (
    <Note
      testId={testId}
      title={title}
      message={(
        <>
          {message}{' '}
          <a href={whatsappUrl()} target="_blank" rel="noreferrer" className="font-semibold underline">
            {linkLabel}
          </a>
        </>
      )}
    />
  );
}
