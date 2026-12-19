import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const PERSONA = { id: 'p-1', name: 'Emma', createdAt: '2026-01-01', photoUrl: 'https://cdn/emma.png' };

const navigation = vi.hoisted(() => ({ segment: 'identidade' as string | null }));
const queries = vi.hoisted(() => ({
  personas: { isError: false, isPending: false, isFetching: false, data: [] as unknown[], refetch: vi.fn() },
}));
const store = vi.hoisted(() => ({ state: { result: null as unknown } }));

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
vi.mock('../../../persona/persona-page-skeleton', () => ({ PersonaPageSkeleton: () => <p>skeleton</p> }));
vi.mock('../../../persona/persona-sections', () => ({
  PersonaIdentityCardSection: () => <section data-testid="identity-section" />,
  PersonaBibleSection: () => <section data-testid="bible-section" />,
  PersonaMemorySection: () => <section data-testid="memory-section" />,
}));
vi.mock('../../../persona/persona-preferences-section', () => ({ PersonaPreferencesSection: () => null }));
vi.mock('../../../persona/persona-publishing-accounts-section', () => ({
  PersonaPublishingAccountsSection: () => <section data-testid="accounts-section" />,
}));
vi.mock('../../../persona/pipeline/persona-pipeline-editor', () => ({ PersonaPipelineEditor: () => <section data-testid="pipeline-section" /> }));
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
  FormProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('../../../posts/scripts/scripts-list', () => ({
  ScriptsList: ({ personaId }: { personaId: string }) => <section data-testid="kit-scripts">{personaId}</section>,
}));
vi.mock('../../../metrics/metrics-dashboard', () => ({
  MetricsDashboard: ({ personaId }: { personaId: string }) => <section data-testid="kit-metrics">{personaId}</section>,
}));

import { PersonaKit } from '../persona-kit';

describe('PersonaKit', () => {
  const scrolled = vi.fn();

  beforeEach(() => {
    navigation.segment = 'identidade';
    queries.personas = { isError: false, isPending: false, isFetching: false, data: [PERSONA], refetch: vi.fn() };
    store.state = { result: null };
    scrolled.mockReset();
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      scrolled(this.id);
    };
  });

  it('shows everything about the persona on one full-screen page', () => {
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit')).toHaveClass('fixed', 'inset-0');
    for (const testId of ['pipeline-section', 'identity-section', 'memory-section', 'bible-section', 'accounts-section', 'kit-scripts', 'kit-metrics']) {
      expect(screen.getByTestId(testId)).toBeVisible();
    }
    expect(screen.getByTestId('persona-kit-name')).toHaveTextContent('Emma');
    expect(screen.getByTestId('kit-submit')).toHaveTextContent('p-1');
    expect(screen.getByRole('link', { name: 'personaKit.back' })).toHaveAttribute('href', '/personas');
    expect(screen.getByRole('link', { name: 'personaKit.openPrompts' })).toHaveAttribute('href', '/recipes');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('scrolls to the section named in the address', () => {
    navigation.segment = 'contas';
    render(<PersonaKit personaId="p-1" />);
    expect(scrolled).toHaveBeenCalledWith('persona-kit-contas');
  });

  it('stays at the top on the pipeline address', () => {
    navigation.segment = 'pipeline';
    render(<PersonaKit personaId="p-1" />);
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('renders only the not-found child for an unknown step', () => {
    navigation.segment = 'abc';
    render(<PersonaKit personaId="p-1"><p>not-found-page</p></PersonaKit>);
    expect(screen.getByText('not-found-page')).toBeInTheDocument();
    expect(screen.queryByTestId('persona-kit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kit-submit')).not.toBeInTheDocument();
  });

  it('confirms a saved edit instead of leaving the kit', () => {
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
