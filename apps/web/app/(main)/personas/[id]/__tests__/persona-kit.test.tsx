import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';

const PERSONA = { id: 'p-1', name: 'Emma', createdAt: '2026-01-01', photoUrl: 'https://cdn/emma.png' };

const navigation = vi.hoisted(() => ({ segment: 'identidade' as string | null }));
const queries = vi.hoisted(() => ({
  personas: { isError: false, isPending: false, isFetching: false, data: [] as unknown[], refetch: vi.fn() },
}));
const store = vi.hoisted(() => ({ state: { result: null as unknown, publishingAccountsFailed: false } }));

const form = vi.hoisted(() => ({ errors: {} as { name?: unknown } }));

vi.mock('next/navigation', () => ({
  useSelectedLayoutSegment: () => navigation.segment,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => (vars ? `${key}:${Object.values(vars).join('/')}` : key),
  }),
}));
vi.mock('@/lib/store', () => ({
  usePersonaStore: (select: (state: typeof store.state) => unknown) => select(store.state),
}));
vi.mock('@/components/persona-avatar', () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));
vi.mock('../../../persona/persona-form-sync', () => ({ PersonaFormSync: () => null }));
vi.mock('@/components/ui/route-loading', () => ({ RouteLoading: () => <p>loading</p> }));
vi.mock('../../../persona/persona-sections', () => ({
  PersonaIdentityCardSection: () => <section data-testid="identity-section" />,
  PersonaBibleSection: () => <section data-testid="bible-section" />,
  PersonaMemorySection: () => <section data-testid="memory-section" />,
}));
vi.mock('../../../persona/persona-preferences-section', () => ({ PersonaPreferencesSection: () => null }));
vi.mock('../../../persona/persona-publishing-accounts-section', () => ({
  PersonaPublishingAccountsSection: () => <section data-testid="accounts-section" />,
}));
vi.mock('../../../persona/persona-submit', () => ({
  PersonaSubmit: ({ editId }: { editId: string }) => <button type="button" data-testid="kit-submit">{editId}</button>,
}));
vi.mock('../../../persona/persona-form-parts', () => ({
  PersonaAvatarSection: () => null,
  PersonaFeedback: () => <p data-testid="feedback" />,
  PersonaNameField: () => <input aria-label="name" />,
  PersonaPageError: () => <p>load-error</p>,
  usePersonaEditForm: (id: string) => ({
    methods: { formState: {} },
    personasQuery: queries.personas,
    editingPersona: (queries.personas.data as { id: string }[]).find((item) => item.id === id),
  }),
}));
vi.mock('react-hook-form', () => ({
  useFormContext: () => ({ formState: { errors: form.errors } }),
  FormProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('../../../posts/scripts/scripts-list', () => ({
  ScriptsList: ({ personaId }: { personaId: string }) => <section data-testid="kit-scripts">{personaId}</section>,
}));
vi.mock('../../../metrics/metrics-dashboard', () => ({
  MetricsDashboard: ({ personaId }: { personaId: string }) => <section data-testid="kit-metrics">{personaId}</section>,
}));
vi.mock('../persona-prompts-section', () => ({
  default: ({ personaId }: { personaId: string }) => <section data-testid="kit-prompts">{personaId}</section>,
}));

import { PersonaKit } from '../persona-kit';

describe('PersonaKit', () => {
  beforeEach(() => {
    navigation.segment = null;
    queries.personas = { isError: false, isPending: false, isFetching: false, data: [PERSONA], refetch: vi.fn() };
    store.state = { result: null, publishingAccountsFailed: false };
    form.errors = {};
  });

  it('opens on the results with one tab per area', () => {
    render(<PersonaKit personaId="p-1" />);
    const tabs = within(screen.getByRole('navigation', { name: 'personaKit.tabsLabel' })).getAllByRole('link');
    expect(tabs.map((tab) => tab.getAttribute('href'))).toEqual(
      ['resultados', 'prompts', 'roteiros', 'contas', 'identidade', 'personalidade'].map((step) => `/personas/p-1/${step}`),
    );
    expect(screen.getByTestId('persona-kit-tab-resultados')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('kit-metrics')).toBeInTheDocument();
    for (const testId of ['kit-prompts', 'identity-section', 'bible-section', 'accounts-section', 'kit-scripts']) {
      expect(screen.queryByTestId(testId)).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('persona-kit-name')).toHaveTextContent('Emma');
    expect(screen.getByRole('link', { name: 'personaKit.back' })).toHaveAttribute('href', '/personas');
  });

  it.each([
    ['prompts', 'kit-prompts'],
    ['personalidade', 'bible-section'],
    ['roteiros', 'kit-scripts'],
    ['resultados', 'kit-metrics'],
  ])('shows only the %s area and marks its tab', (step, testId) => {
    navigation.segment = step;
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId(testId)).toBeInTheDocument();
    expect(screen.queryByTestId('kit-submit')).not.toBeInTheDocument();
    const current = screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.dataset.testid)).toEqual([`persona-kit-tab-${step}`]);
  });

  it('keeps the persona form mounted but shows only the current form area', () => {
    navigation.segment = 'identidade';
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('identity-section').closest('[hidden]')).toBeNull();
    expect(screen.getByTestId('identity-section')).not.toBeVisible();
    fireEvent.click(screen.getByText('personaKit.identityCardToggle'));
    expect(screen.getByTestId('identity-section')).toBeVisible();
    expect(screen.getByTestId('accounts-section')).not.toBeVisible();
    expect(screen.getByTestId('kit-submit')).toHaveTextContent('p-1');
  });

  it('points to the accounts area when saving needs an account', () => {
    navigation.segment = 'identidade';
    store.state.result = { success: false, error: 'publishing.mustSelectAccount' };
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByRole('link', { name: 'personaKit.goToContas' })).toHaveAttribute('href', '/personas/p-1/contas');
  });

  it('points to the identity area from accounts when the name is rejected', () => {
    navigation.segment = 'contas';
    form.errors = { name: { type: 'min' } };
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByRole('link', { name: 'personaKit.goToIdentidade' })).toHaveAttribute('href', '/personas/p-1/identidade');
  });

  it('explains a disabled save on identity when the accounts failed to load', () => {
    navigation.segment = 'identidade';
    store.state.publishingAccountsFailed = true;
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-accounts-failed')).toHaveTextContent('persona.publishingAccountsLoadError');
  });

  it('renders only the not-found child for an unknown step', () => {
    navigation.segment = 'abc';
    render(<PersonaKit personaId="p-1"><p>not-found-page</p></PersonaKit>);
    expect(screen.getByText('not-found-page')).toBeInTheDocument();
    expect(screen.queryByTestId('persona-kit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kit-submit')).not.toBeInTheDocument();
  });

  it('confirms a saved edit instead of leaving the kit', () => {
    navigation.segment = 'identidade';
    store.state.result = { success: true };
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-saved')).toHaveTextContent('personaKit.saved');
    expect(screen.queryByTestId('feedback')).not.toBeInTheDocument();
  });

  it('says so when the persona does not exist', () => {
    render(<PersonaKit personaId="missing" />);
    expect(screen.getByTestId('persona-kit-not-found')).toHaveTextContent('personaKit.notFound');
  });
});
