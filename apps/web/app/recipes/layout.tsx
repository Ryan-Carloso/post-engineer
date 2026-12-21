import Link from 'next/link';
import { SessionGate } from '@/components/session-gate';
import { PublicFrame } from '@/components/ui/public-frame';
import { isSelfHosted } from '@/lib/self-hosted';
import { serverSignedIn } from '@/lib/server-signed-in';

export default async function RecipesLayout({ children }: { children: React.ReactNode }) {
  const initialSignedIn = await serverSignedIn('[recipes]');
  return (
    <SessionGate
      selfHosted={isSelfHosted()}
      scope="[recipes]"
      initialSignedIn={initialSignedIn}
      signedOutFrame={(
        <PublicFrame mainClassName="w-full flex-1 px-4 pt-6 pb-16 sm:px-6 md:px-8 md:pt-10 lg:px-10">
          <div className="mx-auto mb-6 w-full max-w-375">
            <Link href="/" className="text-sm text-muted-text hover:text-ink">
              ← Post Engineer
            </Link>
          </div>
        </PublicFrame>
      )}
    >
      {children}
    </SessionGate>
  );
}
