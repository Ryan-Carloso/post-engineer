import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { CheckboxTileGroup } from '@/components/ui/checkbox';
import { InlineFieldError, SectionDivider } from '@/components/ui/form-field';
import { Label } from '@/components/ui/label';
import { RadioCardGroup } from '@/components/ui/radio-group';
import { SelectField } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

const meta = {
  title: 'UI/Form',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

export const LabelAndSwitch: StoryObj = {
  name: 'Label + Switch',
  render: () => {
    function SwitchDemo() {
      const [on, setOn] = useState(true);
      return (
        <div className="space-y-6" style={{ maxWidth: 360 }}>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="demo-switch">Publicar automaticamente</Label>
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

export const CheckboxTiles: StoryObj = {
  name: 'CheckboxTileGroup',
  render: () => {
    function Demo() {
      const [value, setValue] = useState<string[]>(['youtube']);
      return (
        <CheckboxTileGroup
          name="providers"
          value={value}
          onValueChange={setValue}
          aria-label="Provedores"
          options={[
            { value: 'youtube', label: 'YouTube' },
            { value: 'bluesky', label: 'Bluesky' },
            { value: 'linkedin', label: 'LinkedIn' },
          ]}
        />
      );
    }
    return (
      <div style={{ maxWidth: 480 }}>
        <Demo />
      </div>
    );
  },
};

export const RadioCards: StoryObj = {
  name: 'RadioCardGroup',
  render: () => {
    function Demo() {
      const [value, setValue] = useState('agendar');
      return (
        <RadioCardGroup
          name="action"
          value={value}
          onValueChange={setValue}
          aria-label="Ação"
          options={[
            { value: 'agendar', label: 'Agendar', hint: 'Entra na fila de publicação' },
            { value: 'rascunho', label: 'Rascunho', hint: 'Não publica' },
          ]}
        />
      );
    }
    return (
      <div style={{ maxWidth: 480 }}>
        <Demo />
      </div>
    );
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
