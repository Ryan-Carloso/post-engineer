import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const PERSONA = { id: 'p-1', name: 'Emma', createdAt: '2026-01-01', photoUrl: 'https://cdn/emma.png' };
const OTHER = { id: 'p-2', name: 'Lucas', createdAt: '2026-01-02' };

const navigation = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), segment: 'identidade' as string | null }));
const queries = vi.hoisted(() => ({
  personas: { isError: false, isPending: false, isFetching: false, data: [] as unknown[], refetch: vi.fn() },
  bible: { isSuccess: true, data: { bible: null as unknown, bibleUpdatedAt: null } },
  card: { isSuccess: true, data: null as unknown },
  pipeline: { data: { ok: false } as unknown },
}));
const store = vi.hoisted(() => ({
  state: { publishingAccountsLoaded: true, publishingAccountsFailed: false, loadedPublishingAccounts: null as unknown, result: null as unknown },
}));
const form = vi.hoisted(() => ({ errors: {} as { name?: unknown } }));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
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
vi.mock('@/lib/persona-bible-api', () => ({ usePersonaBibleQuery: () => queries.bible }));
vi.mock('@/lib/persona-identity-card-api', () => ({ usePersonaIdentityCardQuery: () => queries.card }));
vi.mock('@/lib/persona-pipeline-api', () => ({ usePersonaPipelineQuery: () => queries.pipeline }));
vi.mock('@/components/ui/select', () => ({
  SelectField: ({ value, options, onValueChange, ...props }: {
    value: string;
    options: { value: string; label: string }[];
    onValueChange: (next: string) => void;
    'data-testid'?: string;
    'aria-label'?: string;
  }) => (
    <div data-testid={props['data-testid']} aria-label={props['aria-label']} data-value={value}>
      {options.map((option) => (
        <button key={option.value} type="button" onClick={() => onValueChange(option.value)}>{option.label}</button>
      ))}
    </div>
  ),
}));
vi.mock('@/components/persona-avatar', () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));
vi.mock('../../../persona/persona-form-sync', () => ({ PersonaFormSync: () => null }));
vi.mock('../../../persona/persona-page-skeleton', () => ({ PersonaPageSkeleton: () => <p>skeleton</p> }));
vi.mock('../../../persona/persona-identity-card-section', () => ({ PersonaIdentityCardSection: () => <section data-testid="identity-section" /> }));
vi.mock('../../../persona/persona-bible-section', () => ({ PersonaBibleSection: () => <section data-testid="bible-section" /> }));
vi.mock('../../../persona/persona-memory-section', () => ({ PersonaMemorySection: () => <section data-testid="memory-section" /> }));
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
  useFormContext: () => ({ formState: { errors: form.errors } }),
}));

vi.mock('../../../posts/scripts/scripts-list', () => ({
  ScriptsList: ({ personaId }: { personaId: string }) => <section data-testid="kit-scripts">{personaId}</section>,
}));
vi.mock('../../../metrics/metrics-dashboard', () => ({
  MetricsDashboard: ({ personaId }: { personaId: string }) => <section data-testid="kit-metrics">{personaId}</section>,
}));

import { PersonaKit } from '../persona-kit';

describe('PersonaKit', () => {
  beforeEach(() => {
    navigation.segment = 'identidade';
    navigation.push.mockReset();
    queries.personas = { isError: false, isPending: false, isFetching: false, data: [PERSONA, OTHER], refetch: vi.fn() };
    queries.bible = { isSuccess: true, data: { bible: null, bibleUpdatedAt: null } };
    queries.card = { isSuccess: true, data: null };
    queries.pipeline = { data: { ok: false } };
    store.state = { publishingAccountsLoaded: true, publishingAccountsFailed: false, loadedPublishingAccounts: null, result: null };
    form.errors = {};
  });

  it('links all six steps and marks the current one', () => {
    navigation.segment = 'personalidade';
    render(<PersonaKit personaId="p-1" />);
    const steps = ['identidade', 'personalidade', 'roteiros', 'pipeline', 'contas', 'resultados'];
    for (const step of steps) {
      expect(screen.getByTestId(`persona-kit-step-${step}`)).toHaveAttribute('href', `/personas/p-1/${step}`);
    }
    expect(screen.getByTestId('persona-kit-step-personalidade')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('persona-kit-step-identidade')).not.toHaveAttribute('aria-current');
    expect(screen.getByTestId('persona-kit-name')).toHaveTextContent('Emma');
  });

  it('keeps the persona form mounted but shows only the current form step', () => {
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('identity-section')).toBeVisible();
    expect(screen.getByTestId('accounts-section')).not.toBeVisible();
    expect(screen.getByTestId('kit-submit')).toHaveTextContent('p-1');
    expect(screen.queryByTestId('bible-section')).not.toBeInTheDocument();
  });

  it('shows the publishing accounts on the contas step', () => {
    navigation.segment = 'contas';
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('accounts-section')).toBeVisible();
    expect(screen.getByTestId('identity-section')).not.toBeVisible();
    expect(screen.getByTestId('kit-submit')).toBeInTheDocument();
  });

  it.each([
    ['personalidade', 'bible-section'],
    ['pipeline', 'pipeline-section'],
  ])('renders the %s editor without a save button', (step, testId) => {
    navigation.segment = step;
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId(testId)).toBeInTheDocument();
    expect(screen.queryByTestId('kit-submit')).not.toBeInTheDocument();
  });

  it('shows the persona scripts inside the roteiros step', () => {
    navigation.segment = 'roteiros';
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('kit-scripts')).toHaveTextContent('p-1');
    expect(screen.getByRole('link', { name: 'personaKit.openPrompts' })).toHaveAttribute('href', '/recipes');
  });

  it('shows the persona metrics inside the resultados step', () => {
    navigation.segment = 'resultados';
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('kit-metrics')).toHaveTextContent('p-1');
  });

  it('counts finished steps from the loaded persona data', () => {
    queries.card = { isSuccess: true, data: { version: 3, identity: { description: 'x' } } };
    queries.bible = { isSuccess: true, data: { bible: { summary: 'Fitness coach' }, bibleUpdatedAt: null } };
    store.state.loadedPublishingAccounts = { youtube: ['UC1'] };
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-progress')).toHaveTextContent('personaKit.progress:3/6');
    expect(screen.getByTestId('persona-kit-step-identidade')).toHaveAttribute('data-state', 'done');
    expect(screen.getByTestId('persona-kit-step-pipeline')).toHaveAttribute('data-state', 'unknown');
  });

  it('numbers every step, finished ones included', () => {
    store.state.loadedPublishingAccounts = { youtube: ['UC1'] };
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-step-contas')).toHaveAttribute('data-state', 'done');
    expect(screen.getByTestId('persona-kit-step-contas')).toHaveTextContent('5personaKit.stepContas');
  });

  it('switches persona and keeps the current step', () => {
    navigation.segment = 'pipeline';
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-switch')).toHaveAttribute('data-value', 'p-1');
    fireEvent.click(screen.getByRole('button', { name: 'Lucas' }));
    expect(navigation.push).toHaveBeenCalledWith('/personas/p-2/pipeline');
  });

  it('points to the contas step when saving needs an account', () => {
    store.state.result = { success: false, error: 'publishing.mustSelectAccount' };
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-needs-account')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'personaKit.goToContas' })).toHaveAttribute('href', '/personas/p-1/contas');
  });

  it.each([
    ['the form rejects the name', () => { form.errors = { name: { type: 'min' } }; }],
    ['the submit rejects the name', () => { store.state.result = { success: false, error: 'persona.errName' }; }],
  ])('points to the identidade step from contas when %s', (_label, arrange) => {
    navigation.segment = 'contas';
    arrange();
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-needs-name')).toHaveTextContent('persona.errName');
    expect(screen.getByRole('link', { name: 'personaKit.goToIdentidade' })).toHaveAttribute('href', '/personas/p-1/identidade');
  });

  it('explains a disabled save on identidade when the accounts failed to load', () => {
    store.state.publishingAccountsLoaded = false;
    store.state.publishingAccountsFailed = true;
    render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-accounts-failed')).toHaveTextContent('persona.publishingAccountsLoadError');
    expect(screen.getByRole('link', { name: 'personaKit.goToContas' })).toHaveAttribute('href', '/personas/p-1/contas');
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

  it('dresses the header and steps for a regular step', () => {
    const { container } = render(<PersonaKit personaId="p-1" />);
    expect(screen.getByTestId('persona-kit-cover')).toHaveClass('h-20');
    expect(container.querySelector('header')).toHaveClass('rounded-2xl', 'border', 'bg-card');
    expect(screen.getByTestId('persona-kit-name')).toHaveClass('text-xl');
    expect(screen.getByTestId('persona-kit-progress')).toHaveClass('text-sm');
    const nav = container.querySelector('nav');
    expect(nav).toHaveClass('sticky');
    expect(nav?.querySelector('ol')).toHaveClass('rounded-xl', 'grid-cols-3');
    expect(screen.getByTestId('persona-kit-step-identidade')).toHaveClass('min-h-11', 'bg-white');
    expect(screen.getByTestId('persona-kit-step-contas')).toHaveClass('hover:bg-muted');
    expect(screen.getByTestId('persona-kit-step-contas')).not.toHaveClass('bg-white');
    expect(container.querySelector('[data-step="identidade"]')).not.toHaveClass('bg-[#070914]');
  });

  it('flattens the header and inlines the steps on the pipeline step', () => {
    navigation.segment = 'pipeline';
    const { container } = render(<PersonaKit personaId="p-1" />);
    expect(screen.queryByTestId('persona-kit-cover')).not.toBeInTheDocument();
    const header = container.querySelector('header');
    expect(header?.className).toBe('');
    expect(header?.firstElementChild).toHaveClass('py-2.5');
    expect(header?.firstElementChild).not.toHaveClass('-mt-9');
    expect(screen.getByTestId('persona-kit-name')).toHaveClass('text-base');
    expect(screen.getByTestId('persona-kit-progress')).toHaveClass('text-xs');
    const nav = container.querySelector('nav');
    expect(nav).toHaveClass('@container', 'min-w-0');
    expect(nav).not.toHaveClass('sticky');
    expect(nav?.querySelector('ol')).toHaveClass('lg:flex-nowrap');
    expect(screen.getByTestId('persona-kit-step-pipeline')).toHaveClass('rounded-full', 'bg-white', 'px-2.5');
    expect(screen.getByTestId('persona-kit-step-pipeline')).not.toHaveClass('min-h-11');
    expect(screen.getByTestId('persona-kit-step-identidade')).toHaveClass('hover:bg-muted');
    expect(screen.getByTestId('persona-kit-step-identidade')).not.toHaveClass('bg-white');
    expect(container.querySelector('[data-step="pipeline"]')).toHaveClass('bg-[#070914]');
  });

  it('hides the persona switcher when there is only one persona', () => {
    queries.personas = { isError: false, isPending: false, isFetching: false, data: [PERSONA], refetch: vi.fn() };
    render(<PersonaKit personaId="p-1" />);
    expect(screen.queryByTestId('persona-kit-switch')).not.toBeInTheDocument();
  });
});
