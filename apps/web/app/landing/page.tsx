import { PublicFrame } from '@/components/ui/public-frame';
import { LandingHeader } from './header';
import { LandingHero } from './hero';
import { LandingSections } from './sections';

export default function LandingPage() {
  return (
    <PublicFrame header={<LandingHeader />} mainClassName="flex-1">
      <LandingHero />
      <LandingSections />
    </PublicFrame>
  );
}
