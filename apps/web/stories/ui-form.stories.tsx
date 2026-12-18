import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { FieldLabel, InlineFieldError, SectionDivider } from '@/components/ui/form-field';
import { SelectField } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

const meta = {
  title: 'UI/Form',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

export const FieldLabelAndSwitch: StoryObj = {
  name: 'FieldLabel + Switch',
  render: () => {
    function SwitchDemo() {
      const [on, setOn] = useState(true);
      return (
        <div className="space-y-6" style={{ maxWidth: 360 }}>
          <div className="flex items-center justify-between gap-3">
            <FieldLabel htmlFor="demo-switch">Publicar automaticamente</FieldLabel>
            <Switch id="demo-switch" checked={on} onCheckedChange={setOn} aria-label="Publicar automaticamente" />
          </div>
          <Separator />
          <SectionDivider label="Conta" />
          <InlineFieldError message="Campo obrigatório" />
        </div>
      );
    }
    return <SwitchDemo />;
  },
};

export const Select: StoryObj = {
  name: 'SelectField',
  render: () => {
    function Demo() {
      const [value, setValue] = useState<string | null>('youtube');
      return (
        <div style={{ maxWidth: 320 }}>
          <SelectField
            value={value}
            onValueChange={setValue}
            placeholder="Escolha a conta"
            aria-label="Conta"
            options={[
              { value: 'youtube', label: 'YouTube — @canal' },
              { value: 'bluesky', label: 'Bluesky — @conta.bsky.social' },
              { value: 'linkedin', label: 'LinkedIn desativado', disabled: true },
            ]}
          />
        </div>
      );
    }
    return <Demo />;
  },
};

export const TabsStory: StoryObj = {
  name: 'Tabs',
  render: () => (
    <Tabs defaultValue="posts" style={{ maxWidth: 480 }}>
      <TabsList>
        <TabsTrigger value="posts">Posts</TabsTrigger>
        <TabsTrigger value="scripts">Scripts</TabsTrigger>
        <TabsTrigger value="review">Revisão</TabsTrigger>
      </TabsList>
      <p className="mt-3 text-sm text-muted-foreground">Tabs sem painel: o conteúdo troca na página.</p>
    </Tabs>
  ),
};
