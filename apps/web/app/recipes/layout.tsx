import { isSelfHosted } from '@/lib/self-hosted';
import ViewerGate from './viewer-gate';

export default function RecipesLayout({ children }: { children: React.ReactNode }) {
  return <ViewerGate selfHosted={isSelfHosted()}>{children}</ViewerGate>;
}
