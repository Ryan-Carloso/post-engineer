import { redirect } from 'next/navigation';
import { AppShell } from '@/components/ui/app-shell';
import GithubStarPrompt from '@/components/github-star-prompt';
import { OAuthConfiguredProvider } from '@/lib/oauth-configured-context';
import { oauthProviderConfig } from '@/lib/oauth-provider-configured';
import { serverSignedIn } from '@/lib/server-signed-in';
import { isSelfHosted } from '@/lib/self-hosted';
import { isWhopConfigured } from '@/lib/whop/whop-client';

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  const signedIn = await serverSignedIn('[main-layout]');
  if (!signedIn) redirect('/landing');
  const selfHosted = isSelfHosted();
  return (
    <OAuthConfiguredProvider configured={oauthProviderConfig(selfHosted)} whopConfigured={isWhopConfigured()}>
      <AppShell selfHosted={selfHosted}>{children}</AppShell>
      <GithubStarPrompt />
    </OAuthConfiguredProvider>
  );
}
