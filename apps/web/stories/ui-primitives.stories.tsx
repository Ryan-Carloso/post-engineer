import type { Meta, StoryObj } from '@storybook/react-vite';
import { Inbox } from 'lucide-react';
import { useState } from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Note, type NoteSize, type NoteTone } from '@/components/ui/note';
import { PageHeader } from '@/components/ui/page-header';
import { StatTile } from '@/components/ui/stat-tile';
import { ThemeToggle, type ThemeChoice } from '@/components/ui/theme-toggle';

const meta = {
  title: 'UI/Primitives',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

type ButtonArgs = {
  label: string;
  variant: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
  size: 'default' | 'sm' | 'lg' | 'icon';
  disabled: boolean;
};
export const ButtonStory: StoryObj<ButtonArgs> = {
  name: 'Button',
  args: { label: 'Agendar post', variant: 'default', size: 'default', disabled: false },
  argTypes: {
    label: { control: 'text' },
    variant: { control: 'select', options: ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link'] },
    size: { control: 'select', options: ['default', 'sm', 'lg', 'icon'] },
    disabled: { control: 'boolean' },
  },
  render: ({ label, variant, size, disabled }) => (
    <Button variant={variant} size={size} disabled={disabled}>
      {label}
    </Button>
  ),
};

export const ButtonVariants: StoryObj = {
  name: 'Button variants',
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button>Default</Button>
      <Button variant="destructive">Destructive</Button>
      <Button variant="outline">Outline</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="link">Link</Button>
      <Button disabled>Disabled</Button>
    </div>
  ),
};

type BadgeArgs = {label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning' | 'danger' | 'brand' | 'info' | 'accent' | 'muted' | 'dark'};
export const BadgeStory: StoryObj<BadgeArgs> = {
  name: 'Badge',
  args: { label: 'Beta', variant: 'default' },
  argTypes: {
    label: { control: 'text' },
    variant: { control: 'select', options: ['default', 'secondary', 'destructive', 'outline', 'success', 'warning', 'danger', 'brand', 'info', 'accent', 'muted', 'dark'] },
  },
  render: ({ label, variant }) => <Badge variant={variant}>{label}</Badge>,
};

export const CardStory: StoryObj = {
  name: 'Card',
  render: () => (
    <div className="flex max-w-md flex-col gap-4">
      <Card as="section" className="space-y-1.5">
        <h3 className="text-2xl leading-none font-semibold tracking-tight">Persona</h3>
        <p className="text-sm text-muted-foreground">Descrição do card em muted-foreground.</p>
        <p className="text-sm">Conteúdo</p>
        <Button size="sm">Ação</Button>
      </Card>
      <Card padding="sm">
        <p className="text-sm">Padding sm</p>
      </Card>
      <Card padding="lg">
        <p className="text-sm">Padding lg</p>
      </Card>
      <Card variant="clipped" padding="none">
        <p className="p-4 text-sm">Clipped, sem padding</p>
      </Card>
    </div>
  ),
};

export const AvatarStory: StoryObj = {
  name: 'Avatar',
  render: () => (
    <div className="flex items-center gap-3">
      <Avatar>
        <AvatarImage src="https://avatars.githubusercontent.com/u/1?v=4" alt="Usuário" />
        <AvatarFallback>PE</AvatarFallback>
      </Avatar>
      <Avatar>
        <AvatarFallback>AN</AvatarFallback>
      </Avatar>
    </div>
  ),
};

type StatTileArgs = { label: string; value: string; hint: string; withSeries: boolean };
export const StatTileStory: StoryObj<StatTileArgs> = {
  name: 'StatTile',
  args: { label: 'Posts publicados', value: '128', hint: 'últimos 30 dias', withSeries: false },
  argTypes: {
    label: { control: 'text' },
    value: { control: 'text' },
    hint: { control: 'text' },
    withSeries: { control: 'boolean' },
  },
  render: ({ label, value, hint, withSeries }) => (
    <div style={{ maxWidth: 280 }}>
      <StatTile label={label} value={value} hint={hint} series={withSeries ? [4, 6, 5, 9, 7, 12] : undefined} />
    </div>
  ),
};

export const EmptyStateStory: StoryObj = {
  name: 'EmptyState',
  render: () => (
    <EmptyState
      icon={Inbox}
      title="Nenhum post ainda"
      description="Quando você agendar o primeiro post, ele aparece aqui."
      action={<Button size="sm">Novo post</Button>}
    />
  ),
};

type NoteArgs = { title: string; message: string; tone: NoteTone; size: NoteSize; dismissible: boolean };
export const NoteStory: StoryObj<NoteArgs> = {
  name: 'Note',
  args: { title: 'Aviso', message: 'Texto da nota.', tone: 'warning', size: 'default', dismissible: true },
  argTypes: {
    title: { control: 'text' },
    message: { control: 'text' },
    tone: { control: 'select', options: ['warning', 'info'] },
    size: { control: 'select', options: ['default', 'compact'] },
    dismissible: { control: 'boolean' },
  },
  render: (args) => <NoteDemo {...args} />,
};

function NoteDemo({ title, message, tone, size, dismissible }: NoteArgs) {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;
  return (
    <div style={{ maxWidth: 560 }}>
      {dismissible ? (
        <Note title={title} message={message} tone={tone} size={size} onDismiss={() => setVisible(false)} dismissLabel="Fechar" />
      ) : (
        <Note title={title} message={message} tone={tone} size={size} />
      )}
    </div>
  );
}

export const PageHeaderStory: StoryObj = {
  name: 'PageHeader',
  render: () => (
    <div className="space-y-8">
      {(['plain', 'dark', 'accent', 'simple'] as const).map((variant) => (
        <PageHeader
          key={variant}
          variant={variant}
          icon={<Inbox />}
          title="Posts"
          description="Tudo que está agendado, em revisão ou publicado."
          actions={<Button>Novo post</Button>}
        />
      ))}
    </div>
  ),
};

function ThemeToggleDemo() {
  const [value, setValue] = useState<ThemeChoice>('system');
  return (
    <ThemeToggle
      value={value}
      onChange={setValue}
      labels={{ group: 'Tema', light: 'Claro', dark: 'Escuro', system: 'Sistema' }}
    />
  );
}

export const ThemeToggleStory: StoryObj = {
  name: 'ThemeToggle',
  render: () => <ThemeToggleDemo />,
};
