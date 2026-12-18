import type { Meta, StoryObj } from '@storybook/react-vite';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { CalendarProvider } from '@/components/calendar-provider';
import { MonthView } from '@/components/month-view';
import ApiKeyPermissionsForm from '@/components/ui/api-key-permissions-form';
import ApiKeysSection from '@/components/ui/api-keys-section';
import ApiKeysTable from '@/components/ui/api-keys-table';
import { AccountPanel } from '@/components/ui/account-panel';
import { AppShell } from '@/components/ui/app-shell';
import type { ApiKeyItem } from '@/lib/api-keys-client';
import type { CalendarEvent } from '@/components/calendar-types';
import { ptBR } from 'date-fns/locale';

const meta = {
  title: 'Data-bound/API keys e sessão',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

const PERSONAS = [
  { id: 'persona-ana', name: 'Ana Criadora' },
  { id: 'persona-bea', name: 'Bea Nova' },
];

const KEYS: ApiKeyItem[] = [
  {
    id: 'key-1', name: 'Deploy', keyPrefix: 'pe_live_ab12', personaIds: ['persona-ana'],
    createdAt: '2026-12-01T12:00:00.000Z', lastUsedAt: '2026-12-10T12:00:00.000Z', revokedAt: null,
  },
  {
    id: 'key-2', name: 'Todas as personas', keyPrefix: 'pe_live_cd34', personaIds: null,
    createdAt: '2026-12-02T12:00:00.000Z', lastUsedAt: null, revokedAt: null,
  },
  {
    id: 'key-3', name: 'Nenhuma persona', keyPrefix: 'pe_live_ef56', personaIds: [],
    createdAt: '2026-12-03T12:00:00.000Z', lastUsedAt: null, revokedAt: null,
  },
  {
    id: 'key-4', name: 'Revogada', keyPrefix: 'pe_live_gh78', personaIds: ['persona-bea'],
    createdAt: '2026-11-01T12:00:00.000Z', lastUsedAt: null, revokedAt: '2026-12-05T12:00:00.000Z',
  },
];

export const ApiKeysSectionStory: StoryObj = {
  name: 'ApiKeysSection (API mock)',
  render: () => (
    <div style={{ maxWidth: 720 }}>
      <ApiKeysSection onKeyCreated={() => undefined} />
    </div>
  ),
};

export const ApiKeysTableStory: StoryObj = {
  name: 'ApiKeysTable',
  render: () => (
    <div style={{ maxWidth: 720 }}>
      <ApiKeysTable keys={KEYS} personas={PERSONAS} busy={false} onEdit={() => undefined} onRevoke={() => undefined} />
    </div>
  ),
};

type FormArgs = { mode: 'create' | 'edit'; pending: boolean; failed: boolean };
export const PermissionsForm: StoryObj<FormArgs> = {
  name: 'ApiKeyPermissionsForm',
  args: { mode: 'create', pending: false, failed: false },
  argTypes: {
    mode: { control: 'select', options: ['create', 'edit'] },
    pending: { control: 'boolean' },
    failed: { control: 'boolean' },
  },
  render: ({ mode, pending, failed }) => (
    <div style={{ maxWidth: 640 }}>
      <ApiKeyPermissionsForm
        mode={mode}
        personas={PERSONAS}
        personasLoading={false}
        personasLoadFailed={false}
        initialName={mode === 'edit' ? 'Deploy' : ''}
        initialPersonaIds={mode === 'edit' ? ['persona-ana'] : []}
        pending={pending}
        failed={failed}
        onSubmit={() => undefined}
        onCancel={() => undefined}
      />
    </div>
  ),
};

const SESSION_USER = {
  id: 'user-storybook',
  email: 'voce@exemplo.com',
  user_metadata: { name: 'Ana Criadora', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
};

function WithMockSession({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  useState(() => {
    queryClient.setQueryData(['session'], SESSION_USER);
    return true;
  });
  return <>{children}</>;
}

type PanelArgs = { compact: boolean; showVersionBadge: boolean; hideSidebarApiKeysRow: boolean };
export const AccountPanelStory: StoryObj<PanelArgs> = {
  name: 'AccountPanel (sessão mock)',
  args: { compact: false, showVersionBadge: true, hideSidebarApiKeysRow: false },
  argTypes: {
    compact: { control: 'boolean' },
    showVersionBadge: { control: 'boolean' },
    hideSidebarApiKeysRow: { control: 'boolean' },
  },
  render: ({ compact, showVersionBadge, hideSidebarApiKeysRow }) => (
    <WithMockSession>
      <div style={{ maxWidth: 360 }}>
        <AccountPanel compact={compact} showVersionBadge={showVersionBadge} hideSidebarApiKeysRow={hideSidebarApiKeysRow} />
      </div>
    </WithMockSession>
  ),
};

export const AppShellStory: StoryObj = {
  name: 'AppShell (sessão + gate mock)',
  parameters: { layout: 'fullscreen' },
  render: () => (
    <WithMockSession>
      <AppShell>
        <div className="space-y-3">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Conteúdo da página</h1>
          <p className="text-sm text-muted-text">Sidebar, navegação mobile e painel de conta com mocks dedicados.</p>
        </div>
      </AppShell>
    </WithMockSession>
  ),
};

function dayAt(offsetDays: number, hour: number): Date {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(hour, 0, 0, 0);
  return date;
}

const EVENTS: CalendarEvent[] = [
  { id: 'evt-1', title: 'Vídeo da manhã', start: dayAt(0, 10), end: dayAt(0, 11) },
  { id: 'evt-2', title: 'Revisão com Ana', start: dayAt(2, 14), end: dayAt(2, 15), statusNote: 'Aguardando aprovação' },
  { id: 'evt-3', title: 'Post agendado', start: dayAt(5, 9), end: dayAt(5, 10) },
];

export const CalendarMonth: StoryObj = {
  name: 'Calendar provider + MonthView',
  parameters: { layout: 'padded' },
  render: () => (
    <CalendarProvider events={EVENTS} view="month" date={new Date()} locale={ptBR} hourCycle={24} createEvent={() => null}>
      <MonthView showEventPopover={false} />
    </CalendarProvider>
  ),
};
