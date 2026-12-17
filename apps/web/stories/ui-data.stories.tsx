import type { Meta, StoryObj } from '@storybook/react-vite';

import AgentLogos from '@/components/ui/agent-logos';
import ApiKeyCreatedCard from '@/components/ui/api-key-created-card';
import AppLogo from '@/components/ui/app-logo';
import { BetaUsageCard } from '@/components/ui/beta-usage-card';
import { CommunityLinks } from '@/components/ui/community-links';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import McpDocsSection from '@/components/ui/mcp-docs-section';
import { PricingContactCard } from '@/components/ui/pricing-contact';
import { RetentionCurveChart } from '@/components/ui/retention-curve-chart';
import { ScriptReviewCard } from '@/components/ui/script-review-card';
import TextDiffView from '@/components/ui/text-diff-view';
import VersionBadge from '@/components/ui/version-badge';
import WhatsAppFloatingButton from '@/components/ui/whatsapp-button';
import type { VideoScript } from '@/lib/contracts/video-scripts';

const meta = {
  title: 'UI/Data',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

const LINKS = {
  whatsappUrl: 'https://wa.me/5511999999999',
  discordUrl: 'https://discord.gg/exemplo',
  githubUrl: 'https://github.com/Ryan-Carloso/post-engineer',
};

export const BetaUsageAdmitted: StoryObj = {
  name: 'BetaUsageCard admitted',
  render: () => (
    <div style={{ maxWidth: 420 }}>
      <BetaUsageCard
        state={{ kind: 'admitted', published: 8, limit: 10, resetsAt: new Date(Date.now() + 86400000) }}
        {...LINKS}
      />
    </div>
  ),
};

export const BetaUsageWaiting: StoryObj = {
  name: 'BetaUsageCard waiting',
  render: () => (
    <div style={{ maxWidth: 420 }}>
      <BetaUsageCard state={{ kind: 'waiting' }} {...LINKS} />
    </div>
  ),
};

export const CommunityLinksStory: StoryObj = {
  name: 'CommunityLinks',
  render: () => (
    <div style={{ maxWidth: 360 }}>
      <CommunityLinks {...LINKS} />
    </div>
  ),
};

export const AgentLogosStory: StoryObj = {
  name: 'AgentLogos',
  render: () => (
    <div className="space-y-4">
      <AgentLogos agents={['claude', 'openai', 'opencode', 'cursor']} />
      <AgentLogos agents={['claude', 'cursor']} size="sm" />
    </div>
  ),
};

type AppLogoArgs = { size: number };
export const AppLogoStory: StoryObj<AppLogoArgs> = {
  name: 'AppLogo',
  args: { size: 40 },
  argTypes: { size: { control: { type: 'number', min: 16, max: 96, step: 4 } } },
  render: ({ size }) => <AppLogo size={size} />,
};

export const VersionBadgeStory: StoryObj = {
  name: 'VersionBadge',
  render: () => (
    <p className="text-sm">
      Post Engineer <VersionBadge />
    </p>
  ),
};

export const WhatsAppButtonStory: StoryObj = {
  name: 'WhatsAppFloatingButton',
  render: () => <WhatsAppFloatingButton />,
};

export const PricingContactStory: StoryObj = {
  name: 'PricingContactCard',
  render: () => (
    <div style={{ maxWidth: 480 }}>
      <PricingContactCard />
    </div>
  ),
};

export const TextDiffStory: StoryObj = {
  name: 'TextDiffView',
  render: () => (
    <div style={{ maxWidth: 560 }}>
      <TextDiffView
        segments={[
          { kind: 'same', text: 'Texto que continua igual. ' },
          { kind: 'added', text: 'Adicionado.' },
          { kind: 'same', text: ' ' },
          { kind: 'removed', text: 'Removido.' },
        ]}
        summary="2 alterações"
        emptyLabel="Sem alterações"
      />
    </div>
  ),
};

export const RetentionChartStory: StoryObj = {
  name: 'RetentionCurveChart',
  render: () => (
    <div style={{ maxWidth: 640 }}>
      <RetentionCurveChart
        points={[
          { ratio: 0, audienceWatchRatio: 1, relativeRetentionPerformance: null },
          { ratio: 0.25, audienceWatchRatio: 0.72, relativeRetentionPerformance: 0.8 },
          { ratio: 0.5, audienceWatchRatio: 0.54, relativeRetentionPerformance: 0.61 },
          { ratio: 0.75, audienceWatchRatio: 0.41, relativeRetentionPerformance: 0.5 },
          { ratio: 1, audienceWatchRatio: 0.33, relativeRetentionPerformance: 0.42 },
        ]}
        watchingLabel="Assistindo"
        relativeLabel="Relativo ao típico"
        axisLabel={(value) => `${Math.round(value)}%`}
        dropMarker={{ atRatio: 0.18, label: 'Queda' }}
      />
    </div>
  ),
};

const SCRIPT: VideoScript = {
  id: '00000000-0000-4000-8000-000000000001',
  personaId: '00000000-0000-4000-8000-000000000002',
  promptVersionId: null,
  title: 'Rotina da manhã',
  hook: 'Ninguém te conta isso',
  body: 'Cena 1: cozinha, luz natural.',
  scene: { outfit: { top: 'linho branco' }, lighting: 'soft_daylight', framing: 'waist_up' },
  sources: [{ url: 'https://news.example.com/sono', title: 'Estudo do sono', excerpt: 'adultos dormindo sete horas relatam' }],
  sourcesVerifiedAt: new Date(Date.now() - 60000).toISOString(),
  status: 'draft',
  reviewNote: null,
  createdAt: new Date(Date.now() - 120000).toISOString(),
  reviewedAt: null,
  claimedAt: null,
};

export const ScriptReviewStory: StoryObj = {
  name: 'ScriptReviewCard',
  render: () => (
    <div style={{ maxWidth: 640 }}>
      <ScriptReviewCard
        script={SCRIPT}
        personaName="Ana"
        pending={false}
        listen={{
          languageOptions: [
            { value: 'pt-BR', label: 'Português (Brasil)' },
            { value: 'en-US', label: 'English (US)' },
          ],
          language: 'pt-BR',
          speaking: false,
          failed: false,
          onLanguageChange: () => undefined,
          onListen: () => undefined,
          onStop: () => undefined,
        }}
        onDecide={() => undefined}
      />
    </div>
  ),
};

export const ApiKeyCreatedStory: StoryObj = {
  name: 'ApiKeyCreatedCard',
  render: () => (
    <Dialog open>
      <DialogContent>
        <ApiKeyCreatedCard name="Deploy" secret="pe_live_exemplo" onDone={() => undefined} onCreateAnother={() => undefined} />
      </DialogContent>
    </Dialog>
  ),
};

export const McpDocsStory: StoryObj = {
  name: 'McpDocsSection',
  render: () => <McpDocsSection onPromptCopied={() => undefined} />,
};
