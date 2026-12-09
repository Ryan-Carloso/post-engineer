import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ApiKeysSection from '@/components/ui/api-keys-section';

vi.mock('@/lib/api', () => ({
  useApiKeysQuery: vi.fn(),
  useCreateApiKeyMutation: vi.fn(),
  useRevokeApiKeyMutation: vi.fn(),
  useUpdateApiKeyMutation: vi.fn(),
  usePersonasQuery: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) =>
      vars === undefined ? key : `${key}:${JSON.stringify(vars)}`,
    locale: 'pt',
    setLocale: vi.fn(),
  }),
}));

import {
  useApiKeysQuery,
  useCreateApiKeyMutation,
  usePersonasQuery,
  useRevokeApiKeyMutation,
  useUpdateApiKeyMutation,
} from '@/lib/api';

const SECRET = 'pe_live_abcdef1234567890abcdef1234567890';
const PERSONAS = [
  { id: 'persona-a', name: 'Ana', avatarUrl: 'https://cdn.example.com/ana.png', aiLabel: true },
  { id: 'persona-b', name: 'Bia', aiLabel: false },
];

function keyItem(id: string, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name,
    keyPrefix: 'pe_live_test...',
    personaIds: ['persona-a', 'persona-b'],
    approvalMode: 'approval',
    personaPermissions: [
      { personaId: 'persona-a', scopes: ['scripts:create', 'videos:upload'], requiresApproval: true },
      { personaId: 'persona-b', scopes: ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'], requiresApproval: false },
    ],
    createdAt: '2026-09-18T10:00:00.000Z',
    lastUsedAt: null,
    revokedAt: null,
    ...overrides,
  };
}

function mockKeys(keys: unknown[], options: { isLoading?: boolean; isError?: boolean } = {}): void {
  vi.mocked(useApiKeysQuery).mockReturnValue({
    data: keys,
    isLoading: options.isLoading ?? false,
    isError: options.isError ?? false,
  } as never);
}

function mockPersonas(personas: unknown[], isError = false): void {
  vi.mocked(usePersonasQuery).mockReturnValue({ data: personas, isError } as never);
}

function mockCreate(options: { isPending?: boolean; isError?: boolean } = {}): ReturnType<typeof vi.fn> {
  const mutate = vi.fn((_vars: unknown, opts?: { onSuccess?: (result: unknown) => void }) => {
    opts?.onSuccess?.({ id: 'key-new', name: 'created', key: SECRET });
  });
  vi.mocked(useCreateApiKeyMutation).mockReturnValue({
    mutate,
    reset: vi.fn(),
    isPending: options.isPending ?? false,
    isError: options.isError ?? false,
  } as never);
  return mutate;
}

function mockUpdate(options: { isPending?: boolean; isError?: boolean } = {}): ReturnType<typeof vi.fn> {
  const mutate = vi.fn((_vars: unknown, opts?: { onSuccess?: () => void }) => {
    opts?.onSuccess?.();
  });
  vi.mocked(useUpdateApiKeyMutation).mockReturnValue({
    mutate,
    reset: vi.fn(),
    isPending: options.isPending ?? false,
    isError: options.isError ?? false,
  } as never);
  return mutate;
}

function mockRevoke(options: { isPending?: boolean; isError?: boolean } = {}): ReturnType<typeof vi.fn> {
  const mutate = vi.fn();
  vi.mocked(useRevokeApiKeyMutation).mockReturnValue({
    mutate,
    isPending: options.isPending ?? false,
    isError: options.isError ?? false,
  } as never);
  return mutate;
}

function openCreate(): void {
  fireEvent.click(screen.getByTestId('open-create-api-key'));
}

function fillName(value: string): void {
  fireEvent.change(screen.getByTestId('api-key-name-input'), { target: { value } });
}

function grantPersona(id: string): void {
  fireEvent.click(screen.getByTestId(`api-key-persona-check-${id}`));
}

describe('ApiKeysSection permissions dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKeys([]);
    mockPersonas(PERSONAS);
    mockCreate();
    mockUpdate();
    mockRevoke();
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      writable: true,
      configurable: true,
    });
  });

  it('opens a dialog titled for a new key and lists the real personas', () => {
    render(<ApiKeysSection />);
    expect(screen.queryByTestId('create-api-key-form')).not.toBeInTheDocument();
    openCreate();
    expect(screen.getByText('apiKeys.createTitle')).toBeInTheDocument();
    expect(screen.getByText('apiKeys.createSubtitle')).toBeInTheDocument();
    expect(screen.getByTestId('api-key-name-input')).toHaveAttribute('placeholder', 'apiKeys.namePlaceholder');
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText('Bia')).toBeInTheDocument();
    expect(screen.getByText('apiKeys.personaAi')).toBeInTheDocument();
  });

  it('grants a persona with script, upload and approval on, and approve alone does not warn', () => {
    const mutate = mockCreate();
    render(<ApiKeysSection />);
    openCreate();
    fillName('  Integração  ');
    expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    grantPersona('persona-a');
    expect(screen.getByTestId('api-key-persona-persona-a').className).toContain('border-brand');
    expect(screen.getByTestId('api-key-scope-scripts:create')).toBeChecked();
    expect(screen.getByTestId('api-key-scope-videos:upload')).toBeChecked();
    expect(screen.getByTestId('api-key-scope-approve')).not.toBeChecked();
    expect(screen.getByTestId('api-key-requires-approval')).toBeChecked();
    fireEvent.click(screen.getByTestId('api-key-scope-approve'));
    expect(screen.queryByTestId('api-key-autopilot-warning')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      {
        name: 'Integração',
        personas: [{ personaId: 'persona-a', scopes: ['scripts:create', 'videos:upload', 'approve'], requiresApproval: true }],
      },
      expect.any(Object),
    );
  });

  it('shows each key persona as manual or automatic', () => {
    mockKeys([keyItem('key-1', 'Agente')]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByText('apiKeys.manageTitle'));
    expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent('Ana: apiKeys.accessManual · Bia: apiKeys.accessAutomatic');
  });

  it('keeps the empty state when there are no keys', () => {
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByText('apiKeys.manageTitle'));
    expect(screen.getByTestId('api-keys-empty-state')).toBeInTheDocument();
  });

  describe('create form', () => {
    it('blocks submit with a name but no persona, and with a persona but a blank name', () => {
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
      grantPersona('persona-a');
      expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
      fillName('   ');
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    });

    it('unchecking the only granted persona blocks submit again', () => {
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
      grantPersona('persona-a');
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    });

    it('warns only when the approval switch is turned off, not when publish is turned on', () => {
      render(<ApiKeysSection />);
      openCreate();
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('api-key-scope-publish'));
      expect(screen.queryByTestId('api-key-autopilot-warning')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('api-key-requires-approval'));
      expect(screen.getByTestId('api-key-autopilot-warning')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('api-key-requires-approval'));
      expect(screen.queryByTestId('api-key-autopilot-warning')).not.toBeInTheDocument();
    });

    it('sends only the toggled scopes for each granted persona', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('Dois');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('api-key-scope-videos:upload'));
      fireEvent.click(within(screen.getByTestId('api-key-persona-persona-b')).getByRole('button'));
      grantPersona('persona-b');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        {
          name: 'Dois',
          personas: [
            { personaId: 'persona-a', scopes: ['scripts:create'], requiresApproval: true },
            { personaId: 'persona-b', scopes: ['scripts:create', 'videos:upload'], requiresApproval: true },
          ],
        },
        expect.any(Object),
      );
    });

    it('shows the scopes of the selected persona when switching cards', () => {
      render(<ApiKeysSection />);
      openCreate();
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('api-key-scope-approve'));
      fireEvent.click(within(screen.getByTestId('api-key-persona-persona-b')).getByRole('button'));
      expect(screen.getByText('apiKeys.permissionsOf:{"name":"Bia"}')).toBeInTheDocument();
      expect(screen.getByTestId('api-key-scope-approve')).not.toBeChecked();
      expect(screen.getByTestId('api-key-persona-persona-b').className).toContain('border-brand');
    });

    it('disables the scope switches of a selected but ungranted persona', () => {
      render(<ApiKeysSection />);
      openCreate();
      fireEvent.click(within(screen.getByTestId('api-key-persona-persona-b')).getByRole('button'));
      expect(screen.getByTestId('api-key-scope-scripts:create')).toBeDisabled();
      expect(screen.getByTestId('api-key-scope-approve')).toBeDisabled();
    });

    it('creates with only a name when the user has no persona', () => {
      const mutate = mockCreate();
      mockPersonas([]);
      render(<ApiKeysSection />);
      openCreate();
      expect(screen.getByTestId('api-key-personas-none')).toHaveTextContent('apiKeys.personasNone');
      fillName('Sem persona');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(mutate).toHaveBeenCalledWith({ name: 'Sem persona', personas: [] }, expect.any(Object));
    });

    it('shows its own message when personas fail to load', () => {
      mockPersonas([], true);
      render(<ApiKeysSection />);
      openCreate();
      expect(screen.getByTestId('api-key-personas-none')).toHaveTextContent('apiKeys.personasLoadError');
    });

    it('shows a localized error when creating fails', () => {
      mockCreate({ isError: true });
      render(<ApiKeysSection />);
      openCreate();
      expect(screen.getByTestId('create-api-key-error')).toHaveTextContent('apiKeys.createError');
    });

    it('disables every control while the key is being created', () => {
      mockCreate({ isPending: true });
      render(<ApiKeysSection />);
      openCreate();
      expect(screen.getByTestId('api-key-name-input')).toBeDisabled();
      expect(screen.getByTestId('api-key-persona-check-persona-a')).toBeDisabled();
      expect(screen.getByTestId('api-key-scope-approve')).toBeDisabled();
      expect(screen.getByTestId('api-key-cancel')).toBeDisabled();
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    });

    it('closes the dialog on cancel without creating', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('Desisto');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('api-key-cancel'));
      expect(screen.queryByTestId('create-api-key-form')).not.toBeInTheDocument();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('closes the dialog on escape without creating', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('Esc');
      grantPersona('persona-a');
      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
      expect(screen.queryByTestId('create-api-key-form')).not.toBeInTheDocument();
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getByTestId('open-create-api-key')).toBeInTheDocument();
    });
  });

  describe('after creation', () => {
    it('shows the created key in a success dialog with a copy button', async () => {
      const onKeyCreated = vi.fn();
      render(<ApiKeysSection onKeyCreated={onKeyCreated} />);
      expect(onKeyCreated).not.toHaveBeenCalled();
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));

      expect(onKeyCreated).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('create-api-key-form')).not.toBeInTheDocument();
      const dialog = screen.getByRole('dialog');
      const banner = within(dialog).getByTestId('api-key-created-banner');
      expect(within(banner).getByText('apiKeys.keyCreatedTitle')).toBeInTheDocument();
      expect(within(banner).getByText('apiKeys.keyCreatedSubtitle:{"name":"created"}')).toBeInTheDocument();
      expect(within(banner).getByText('apiKeys.warningCopyOnce')).toBeInTheDocument();
      expect(within(dialog).getByTestId('raw-api-key-value')).toHaveValue(SECRET);

      fireEvent.click(screen.getByTestId('copy-api-key-btn'));
      expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(SECRET);
      expect(await screen.findByText('apiKeys.copied')).toBeInTheDocument();
    });

    it('closes the success dialog on "done" and brings the create button back', () => {
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(screen.queryByTestId('open-create-api-key')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('api-key-done-btn'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByTestId('raw-api-key-value')).not.toBeInTheDocument();
      expect(screen.getByTestId('open-create-api-key')).toBeInTheDocument();
    });

    it('closes the success dialog on escape so the secret does not stay on screen', () => {
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByTestId('raw-api-key-value')).not.toBeInTheDocument();
      expect(screen.getByTestId('open-create-api-key')).toBeInTheDocument();
    });

    it('does not hand the secret to the page callback', () => {
      const onKeyCreated = vi.fn();
      render(<ApiKeysSection onKeyCreated={onKeyCreated} />);
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(onKeyCreated).toHaveBeenCalledWith();
    });

    it('reopens a fresh form from "create another" and drops the shown secret', () => {
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      fireEvent.click(screen.getByTestId('create-another-key-btn'));
      expect(screen.getByTestId('create-api-key-form')).toBeInTheDocument();
      expect(screen.queryByTestId('raw-api-key-value')).not.toBeInTheDocument();
      expect(screen.getByTestId('api-key-name-input')).toHaveValue('');
    });

    it('hides the create button while the created secret is shown', () => {
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(screen.queryByTestId('open-create-api-key')).not.toBeInTheDocument();
    });
  });

  describe('manage keys', () => {
    it('keeps the existing keys inside a collapsed section with the count', () => {
      mockKeys([keyItem('key-1', 'Agente'), keyItem('key-2', 'Outro')]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('manage-keys')).toHaveTextContent('(2)');
      expect(screen.getByTestId('api-key-row-key-1')).toBeInTheDocument();
      expect(screen.getByTestId('api-key-row-key-2')).toBeInTheDocument();
    });

    it('renders the loading state and the error state inside the section', () => {
      mockKeys([], { isLoading: true });
      const { rerender } = render(<ApiKeysSection />);
      expect(screen.queryByTestId('api-keys-table')).not.toBeInTheDocument();
      expect(screen.queryByTestId('api-keys-empty-state')).not.toBeInTheDocument();
      mockKeys([], { isError: true });
      rerender(<ApiKeysSection />);
      expect(screen.getByText('apiKeys.loadError')).toBeInTheDocument();
    });

    it('styles an active key green and a revoked key red, in the table and the mobile cards', () => {
      mockKeys([
        keyItem('key-1', 'Ativa'),
        keyItem('key-2', 'Revogada', { revokedAt: '2026-09-20T10:00:00.000Z' }),
      ]);
      render(<ApiKeysSection />);
      const table = screen.getByTestId('api-keys-table');
      expect(within(table).getByText('apiKeys.active')).toBeInTheDocument();
      expect(within(table).getByText('apiKeys.revoked')).toBeInTheDocument();
      expect(screen.getAllByText('apiKeys.active').length).toBeGreaterThan(1);
      expect(screen.getAllByText('apiKeys.revoked').length).toBeGreaterThan(1);
    });

    it('shows the all-personas scope for a key without personaIds instead of crashing', () => {
      mockKeys([keyItem('key-1', 'Todas', { personaIds: null, personaPermissions: [] })]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent('apiKeys.scopeAll');
    });

    it('shows the named personas for a legacy key without permission rows', () => {
      mockKeys([keyItem('key-1', 'Legada', { personaIds: ['persona-a'], personaPermissions: [] })]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent(
        'apiKeys.scopeSome:{"count":1,"names":"Ana"}',
      );
    });

    it('offers no edit or revoke action on a revoked key', () => {
      mockKeys([keyItem('key-1', 'Revogada', { revokedAt: '2026-09-20T10:00:00.000Z' })]);
      render(<ApiKeysSection />);
      expect(screen.queryByTestId('edit-key-btn-key-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('revoke-key-btn-key-1')).not.toBeInTheDocument();
    });

    it('collapses long key lists behind a show-all toggle', () => {
      mockKeys([
        keyItem('key-1', 'Um'),
        keyItem('key-2', 'Dois'),
        keyItem('key-3', 'Três'),
        keyItem('key-4', 'Quatro'),
        keyItem('key-5', 'Cinco'),
      ]);
      render(<ApiKeysSection />);
      expect(screen.queryByTestId('api-key-row-key-5')).not.toBeInTheDocument();
      const toggle = screen.getByTestId('api-keys-show-all-toggle');
      expect(toggle).toHaveTextContent('apiKeys.showAll:{"count":5}');
      fireEvent.click(toggle);
      expect(screen.getByTestId('api-key-row-key-5')).toBeInTheDocument();
      expect(screen.getByTestId('api-keys-show-all-toggle')).toHaveTextContent('apiKeys.showFewer');
    });

    it('does not render the show-all toggle when every key fits', () => {
      mockKeys([keyItem('key-1', 'Um'), keyItem('key-2', 'Dois')]);
      render(<ApiKeysSection />);
      expect(screen.queryByTestId('api-keys-show-all-toggle')).not.toBeInTheDocument();
    });

    it('shows the last-used date for a used key and the never-used label otherwise', () => {
      const usedAt = '2026-09-18T10:00:00.000Z';
      mockKeys([
        keyItem('key-1', 'Usada', { lastUsedAt: usedAt }),
        keyItem('key-2', 'Nova', { lastUsedAt: null }),
      ]);
      render(<ApiKeysSection />);
      const table = screen.getByTestId('api-keys-table');
      expect(within(table).getByText(new Date(usedAt).toLocaleDateString())).toBeInTheDocument();
      expect(within(table).getByText('apiKeys.neverUsed')).toBeInTheDocument();
    });
  });

  describe('revoke', () => {
    it('does nothing when the confirmation is declined', () => {
      const mutate = mockRevoke();
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('revoke-key-btn-key-1'));
      expect(mutate).not.toHaveBeenCalled();
    });

    it('revokes when the confirmation is accepted', () => {
      const mutate = mockRevoke();
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('revoke-key-btn-key-1'));
      expect(mutate).toHaveBeenCalledWith('key-1');
    });

    it('shows a localized error when revoking fails', () => {
      mockRevoke({ isError: true });
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('revoke-api-key-error')).toHaveTextContent('apiKeys.revokeError');
    });

    it('disables the row actions while a revoke is pending', () => {
      mockRevoke({ isPending: true });
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('edit-key-btn-key-1')).toBeDisabled();
      expect(screen.getByTestId('revoke-key-btn-key-1')).toBeDisabled();
    });
  });

  describe('edit', () => {
    it('opens an edit form prefilled with the name and grants of the key', () => {
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByText('apiKeys.editTitle')).toBeInTheDocument();
      expect(screen.getByTestId('api-key-name-input')).toHaveValue('Agente');
      expect(screen.getByTestId('api-key-persona-check-persona-a')).toBeChecked();
      expect(screen.getByTestId('api-key-persona-check-persona-b')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-scripts:create')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-videos:upload')).toBeChecked();
    });

    it('prefills the first granted persona scopes when the edit opens', () => {
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('api-key-scope-approve')).not.toBeChecked();
      expect(screen.getByTestId('api-key-scope-publish')).not.toBeChecked();
      fireEvent.click(within(screen.getByTestId('api-key-persona-persona-b')).getByRole('button'));
      expect(screen.getByTestId('api-key-scope-approve')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-publish')).toBeChecked();
    });

    it('falls back to the legacy approval scopes for a key without permission rows', () => {
      mockKeys([
        keyItem('key-1', 'Legada', {
          personaIds: ['persona-a'],
          personaPermissions: [],
          approvalMode: 'approval',
        }),
      ]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('api-key-persona-check-persona-a')).toBeChecked();
      expect(screen.getByTestId('api-key-persona-check-persona-b')).not.toBeChecked();
      expect(screen.getByTestId('api-key-scope-scripts:create')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-videos:upload')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-schedule')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-approve')).not.toBeChecked();
      expect(screen.getByTestId('api-key-scope-publish')).not.toBeChecked();
    });

    it('falls back to every scope on every persona for a legacy yolo key without rows', () => {
      mockKeys([
        keyItem('key-1', 'Yolo', { personaIds: null, personaPermissions: [], approvalMode: 'yolo' }),
      ]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('api-key-persona-check-persona-a')).toBeChecked();
      expect(screen.getByTestId('api-key-persona-check-persona-b')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-approve')).toBeChecked();
      expect(screen.getByTestId('api-key-scope-publish')).toBeChecked();
    });

    it('saves the changed name and scopes, then closes the form', () => {
      const mutate = mockUpdate();
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      fillName('Renomeada');
      fireEvent.click(screen.getByTestId('api-key-scope-approve'));
      fireEvent.click(screen.getByTestId('save-api-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        {
          id: 'key-1',
          name: 'Renomeada',
          personas: [
            { personaId: 'persona-a', scopes: ['scripts:create', 'videos:upload', 'approve'], requiresApproval: true },
            {
              personaId: 'persona-b',
              scopes: ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'],
              requiresApproval: false,
            },
          ],
        },
        expect.any(Object),
      );
      expect(screen.queryByTestId('edit-api-key-form')).not.toBeInTheDocument();
    });

    it('blocks saving when every persona is unchecked', () => {
      const mutate = mockUpdate();
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      grantPersona('persona-a');
      grantPersona('persona-b');
      expect(screen.getByTestId('save-api-key-btn')).toBeDisabled();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('keeps the form open and shows a localized error when saving fails', () => {
      mockUpdate({ isError: true });
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('edit-api-key-error')).toHaveTextContent('apiKeys.updateError');
      expect(screen.getByTestId('edit-api-key-form')).toBeInTheDocument();
    });

    it('disables the edit controls while the save is pending', () => {
      mockKeys([keyItem('key-1', 'Agente')]);
      const { rerender } = render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('api-key-name-input')).not.toBeDisabled();
      mockUpdate({ isPending: true });
      rerender(<ApiKeysSection />);
      expect(screen.getByTestId('api-key-name-input')).toBeDisabled();
      expect(screen.getByTestId('api-key-cancel')).toBeDisabled();
      expect(screen.getByTestId('save-api-key-btn')).toBeDisabled();
    });

    it('closes the form on cancel without saving', () => {
      const mutate = mockUpdate();
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      fillName('Desisto');
      fireEvent.click(screen.getByTestId('api-key-cancel'));
      expect(screen.queryByTestId('edit-api-key-form')).not.toBeInTheDocument();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('drops the edit form when the key is revoked while it is being edited', () => {
      mockKeys([keyItem('key-1', 'Agente')]);
      const { rerender } = render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('edit-api-key-form')).toBeInTheDocument();
      mockKeys([keyItem('key-1', 'Agente', { revokedAt: '2026-09-20T10:00:00.000Z' })]);
      rerender(<ApiKeysSection />);
      expect(screen.queryByTestId('edit-api-key-form')).not.toBeInTheDocument();
    });

    it('clears an earlier save error when another key is opened', () => {
      mockUpdate({ isError: true });
      mockKeys([keyItem('key-1', 'Um'), keyItem('key-2', 'Dois')]);
      const { rerender } = render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('edit-api-key-error')).toBeInTheDocument();
      mockUpdate({ isError: false });
      fireEvent.click(screen.getByTestId('api-key-cancel'));
      fireEvent.click(screen.getByTestId('edit-key-btn-key-2'));
      expect(screen.queryByTestId('edit-api-key-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('edit-api-key-form')).toBeInTheDocument();
      rerender(<ApiKeysSection />);
    });
  });
});
