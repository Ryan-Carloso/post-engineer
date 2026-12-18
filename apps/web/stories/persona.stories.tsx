import type { Meta, StoryObj } from '@storybook/react-vite';
import { FormProvider, useForm } from 'react-hook-form';

import { PersonaPageError, PersonaNameField } from '@/app/(main)/persona/persona-form-parts';
import { PersonaPipelineTemplateField } from '@/app/(main)/persona/persona-page-parts';
import { PageHeader } from '@/components/ui/page-header';
import { SparklesIcon } from '@/lib/ui';
import { PipelinePersonaChip } from '@/app/(main)/persona/pipeline/pipeline-persona-chip';
import { PipelineSavedChip } from '@/app/(main)/persona/pipeline/pipeline-saved-chip';

const meta = {
  title: 'Pages/Persona editor',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

type HeaderArgs = { editing: boolean };
export const Header: StoryObj<HeaderArgs> = {
  name: 'PageHeader accent (persona)',
  args: { editing: false },
  argTypes: { editing: { control: 'boolean' } },
  render: ({ editing }) => (
    <PageHeader variant="accent" icon={<SparklesIcon />} title={editing ? 'Editar persona' : 'Nova persona'} description="Identidade e contas da persona." />
  ),
};

export const PipelineTemplateField: StoryObj = {
  name: 'PersonaPipelineTemplateField',
  render: () => (
    <div style={{ maxWidth: 560 }}>
      <PersonaPipelineTemplateField />
    </div>
  ),
};

type PageErrorArgs = { isRetrying: boolean };
export const PageError: StoryObj<PageErrorArgs> = {
  name: 'PersonaPageError',
  args: { isRetrying: false },
  argTypes: { isRetrying: { control: 'boolean' } },
  render: ({ isRetrying }) => <PersonaPageError isRetrying={isRetrying} onRetry={async () => undefined} />,
};

function NameFieldDemo() {
  const methods = useForm<{ name: string }>({ defaultValues: { name: '' } });
  return (
    <FormProvider {...methods}>
      <PersonaNameField />
    </FormProvider>
  );
}

export const NameField: StoryObj = {
  name: 'PersonaNameField',
  render: () => (
    <div style={{ maxWidth: 420 }}>
      <NameFieldDemo />
    </div>
  ),
};

export const PersonaChip: StoryObj = {
  name: 'PipelinePersonaChip',
  render: () => (
    <PipelinePersonaChip
      currentId="ana"
      currentName="Ana Criadora"
      label="Trocar persona"
      hrefFor={(id) => `/personas/${id}/pipeline`}
      options={[
        { id: 'ana', name: 'Ana Criadora' },
        { id: 'bea', name: 'Bea Nova' },
        { id: 'cida', name: 'Cida Reis' },
      ]}
    />
  ),
};

export const SavedChip: StoryObj = {
  name: 'PipelineSavedChip',
  render: () => (
    <PipelineSavedChip savedAt={Date.now() - 65000} label={(seconds) => `salvo ha ${seconds}s`} />
  ),
};
