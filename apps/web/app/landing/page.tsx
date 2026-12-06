import SiteFooter from '@/components/site-footer';
import { LandingHeader } from './header';
import { LandingHero } from './hero';
import { LandingSections } from './sections';

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <LandingHeader />
      <main className="flex-1">
        <LandingHero />
        <LandingSections />
      </main>
      <SiteFooter />
    </div>
  );
}
