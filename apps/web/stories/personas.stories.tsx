import type { Meta, StoryObj } from '@storybook/react-vite';

import { PersonaCard, PersonasList } from '@/app/(main)/personas/personas-sections';
import { EmptyState as UiEmptyState } from '@/components/ui/empty-state';
import { DeletePersonaModal } from '@/app/(main)/personas/delete-persona-modal';
import { PageHeader } from '@/components/ui/page-header';
import { SparklesIcon } from '@/lib/ui';
import type { PersonaRecord } from '@/lib/persona-record';

const meta = {
  title: 'Pages/Personas',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

const BOUND: PersonaRecord = {
  id: 'persona-ana',
  name: 'Ana Criadora',
  createdAt: '2026-01-01T00:00:00.000Z',
  aiLabel: true,
  boundAccounts: {
    youtube: ['UC-1', 'UC-2'],
    instagram: ['ig-1'],
    bluesky: [],
    linkedin: [],
    threads: [],
    facebook: [],
    pinterest: [],
    '3speak': [],
    rumble: [],
    fanvue: [],
    telegram: [],
  },
};

const UNBOUND: PersonaRecord = {
  id: 'persona-blank',
  name: 'Bea Nova',
  createdAt: '2026-01-02T00:00:00.000Z',
  aiLabel: false,
};

export const Header: StoryObj = {
  name: 'PageHeader accent (personas)',
  render: () => <PageHeader variant="accent" icon={<SparklesIcon />} title="Personas" description="Suas personas de publicação." />,
};
export const EmptyState: StoryObj = {
  name: 'EmptyState (personas)',
  render: () => (
    <UiEmptyState
      icon={SparklesIcon}
      titleAs="h2"
      title="Você ainda não tem personas"
      description="Crie sua primeira persona para agrupar as contas em que ela publica."
    />
  ),
};

export const PageError: StoryObj = {
  name: 'EmptyState error (personas)',
  render: () => (
    <UiEmptyState
      tone="error"
      titleAs="h1"
      title="Não foi possível carregar suas personas."
      description="Verifique sua conexão e tente novamente."
      action={(
        <button
          type="button"
          className="inline-flex items-center justify-center rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-ink"
        >
          Tentar novamente
        </button>
      )}
    />
  ),
};

export const CardBound: StoryObj = {
  name: 'PersonaCard bound',
  render: () => (
    <div style={{ maxWidth: 480 }}>
      <PersonaCard persona={BOUND} onDeleteRequest={() => undefined} />
    </div>
  ),
};

export const CardUnbound: StoryObj = {
  name: 'PersonaCard unbound',
  render: () => (
    <div style={{ maxWidth: 480 }}>
      <PersonaCard persona={UNBOUND} onDeleteRequest={() => undefined} />
    </div>
  ),
};

export const List: StoryObj = {
  name: 'PersonasList',
  render: () => <PersonasList personas={[BOUND, UNBOUND]} />,
};

export const DeleteModal: StoryObj = {
  name: 'DeletePersonaModal',
  render: () => <DeletePersonaModal persona={BOUND} onClose={() => undefined} onDeleted={() => undefined} />,
};
