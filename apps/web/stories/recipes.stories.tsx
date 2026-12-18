import type { Meta, StoryObj } from '@storybook/react-vite';

import CopyPromptBlock from '@/app/recipes/copy-prompt-block';
import HubStep from '@/app/recipes/components/hub-step';
import PromptVersionRow from '@/app/recipes/components/prompt-version-row';
import { PageHeader } from '@/components/ui/page-header';
import { ComposeIcon } from '@/lib/ui';
import { PublicFrame as UiPublicFrame } from '@/components/ui/public-frame';
import RoleSetupSection from '@/app/recipes/components/role-setup-section';
import SignInCta from '@/app/recipes/components/sign-in-cta';
import UserPromptRow from '@/app/recipes/components/user-prompt-row';
import WhyMcpSection from '@/app/recipes/components/why-mcp-section';

const meta = {
  title: 'Pages/Recipes',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

export const Hero: StoryObj = {
  name: 'PageHeader dark (recipes)',
  render: () => <PageHeader variant="dark" icon={<ComposeIcon />} title="Recipes" description="Prompts prontos para o seu agente" />,
};

type HubStepArgs = { number: number; title: string; hint: string; highlighted: boolean; dimmed: boolean };
export const HubStepStory: StoryObj<HubStepArgs> = {
  name: 'HubStep',
  args: { number: 1, title: 'Crie sua chave', hint: 'A chave libera o MCP', highlighted: false, dimmed: false },
  argTypes: {
    number: { control: { type: 'number', min: 1, max: 9 } },
    title: { control: 'text' },
    hint: { control: 'text' },
    highlighted: { control: 'boolean' },
    dimmed: { control: 'boolean' },
  },
  render: ({ number, title, hint, highlighted, dimmed }) => (
    <HubStep number={number} title={title} hint={hint} highlighted={highlighted} dimmed={dimmed}>
      <p className="text-sm text-muted-text">Conteúdo do passo.</p>
    </HubStep>
  ),
};

export const SignIn: StoryObj = {
  name: 'SignInCta',
  render: () => <SignInCta label="Entrar" hint="Entre para criar sua chave de API." />,
};

export const WhyMcp: StoryObj = {
  name: 'WhyMcpSection',
  render: () => <WhyMcpSection />,
};

export const RoleSetup: StoryObj = {
  name: 'RoleSetupSection',
  render: () => <RoleSetupSection />,
};

export const CopyPrompt: StoryObj = {
  name: 'CopyPromptBlock',
  render: () => (
    <div style={{ maxWidth: 720 }}>
      <CopyPromptBlock prompt={'# Prompt de exemplo\n\nEscreva o roteiro do vídeo.'} />
    </div>
  ),
};

export const PublicFrame: StoryObj = {
  name: 'PublicFrame (recipes)',
  parameters: { layout: 'fullscreen' },
  render: () => (
    <UiPublicFrame mainClassName="w-full flex-1 px-4 pt-6 pb-16 sm:px-6 md:px-8 md:pt-10 lg:px-10">
      <p className="text-sm text-ink-soft">Conteúdo público do prompt.</p>
    </UiPublicFrame>
  ),
};

type UserRowArgs = { visibility: 'public' | 'private'; busy: boolean; copied: boolean };
export const UserRow: StoryObj<UserRowArgs> = {
  name: 'UserPromptRow',
  args: { visibility: 'public', busy: false, copied: false },
  argTypes: {
    visibility: { control: 'select', options: ['public', 'private'] },
    busy: { control: 'boolean' },
    copied: { control: 'boolean' },
  },
  render: ({ visibility, busy, copied }) => (
    <ul style={{ maxWidth: 640 }}>
      <UserPromptRow
        prompt={{ slug: 'roteiro-myth', title: 'Roteiro myth', source: 'own', visibility, verified: true }}
        busy={busy}
        copied={copied}
        onCopy={() => undefined}
        onEdit={() => undefined}
        onToggleVisibility={() => undefined}
        onDelete={() => undefined}
      />
    </ul>
  ),
};

export const VersionRow: StoryObj = {
  name: 'PromptVersionRow',
  render: () => (
    <ul style={{ maxWidth: 640 }}>
      <PromptVersionRow
        slug="roteiro-myth"
        entry={{
          versionId: '550e8400-e29b-41d4-a716-446655440000',
          version: 1,
          title: 'Roteiro myth',
          createdAt: '2026-12-01T12:00:00.000Z',
          preview: 'Escreva o roteiro...',
          previewTruncated: false,
          bodyLength: 22,
          current: false,
        }}
        currentTitle="Roteiro myth"
        currentBody="Escreva o roteiro do vídeo."
        currentKind="video"
        expanded={false}
        disabled={false}
        onToggle={() => undefined}
        onRestore={() => undefined}
        onCompare={() => undefined}
      />
    </ul>
  ),
};
