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

function mockPersonas(personas: unknown[], isError = false, isPending = false): void {
  vi.mocked(usePersonasQuery).mockReturnValue({ data: personas, isError, isPending } as never);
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

  it('shows a loading state instead of the empty list while personas load', () => {
    mockPersonas([], false, true);
    render(<ApiKeysSection />);
    openCreate();
    fillName('Agent key');
    expect(screen.getByTestId('api-key-personas-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('api-key-personas-none')).not.toBeInTheDocument();
    expect(screen.queryByTestId('api-key-all-personas')).not.toBeInTheDocument();
    expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
  });

  it('creates a key with the ticked personas and the approval mode', () => {
    const mutate = mockCreate();
    render(<ApiKeysSection />);
    openCreate();
    fillName('  Integração  ');
    grantPersona('persona-a');
    expect(screen.getByTestId('api-key-persona-persona-a').className).toContain('border-brand');
    expect(screen.getByTestId('api-key-requires-approval')).toBeChecked();
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      { name: 'Integração', personaIds: ['persona-a'], approvalMode: 'approval' },
      expect.any(Object),
    );
  });

  it('shows the persona scope and the mode of each key', () => {
    mockKeys([
      keyItem('key-1', 'Agente'),
      keyItem('key-2', 'Yolo', { personaIds: null, approvalMode: 'yolo' }),
    ]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByText('apiKeys.manageTitle'));
    expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent(
      'apiKeys.scopeSome:{"count":2,"names":"Ana, Bia"} · apiKeys.accessManual',
    );
    expect(screen.getByTestId('api-key-scope-key-2')).toHaveTextContent(
      'apiKeys.scopeAll · apiKeys.accessAutomatic',
    );
  });

  it('keeps the empty state when there are no keys', () => {
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByText('apiKeys.manageTitle'));
    expect(screen.getByTestId('api-keys-empty-state')).toBeInTheDocument();
  });

  describe('create form', () => {
    it('creates an every-persona key only after the all-personas toggle, and blocks a blank name', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('   ');
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
      fillName('Integração');
      expect(screen.getByTestId('api-key-all-personas')).not.toBeChecked();
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
      fireEvent.click(screen.getByTestId('api-key-all-personas'));
      expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        { name: 'Integração', personaIds: null, approvalMode: 'approval' },
        expect.any(Object),
      );
    });

    it('blocks submit when every persona is unticked instead of widening to every persona', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
      grantPersona('persona-a');
      grantPersona('persona-a');
      expect(screen.getByTestId('api-key-all-personas')).not.toBeChecked();
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
      fireEvent.click(screen.getByTestId('api-key-all-personas'));
      expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        { name: 'Integração', personaIds: null, approvalMode: 'approval' },
        expect.any(Object),
      );
    });

    it('warns only when the approval switch is turned off', () => {
      render(<ApiKeysSection />);
      openCreate();
      expect(screen.getByTestId('api-key-requires-approval')).toBeChecked();
      expect(screen.queryByTestId('api-key-autopilot-warning')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('api-key-requires-approval'));
      expect(screen.getByTestId('api-key-autopilot-warning')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('api-key-requires-approval'));
      expect(screen.queryByTestId('api-key-autopilot-warning')).not.toBeInTheDocument();
    });

    it('sends every ticked persona in selection order', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('Dois');
      grantPersona('persona-a');
      grantPersona('persona-b');
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        { name: 'Dois', personaIds: ['persona-a', 'persona-b'], approvalMode: 'approval' },
        expect.any(Object),
      );
    });

    it('creates an every-persona key with no persona only after the all-personas toggle', () => {
      const mutate = mockCreate();
      mockPersonas([]);
      render(<ApiKeysSection />);
      openCreate();
      expect(screen.getByTestId('api-key-personas-none')).toHaveTextContent('apiKeys.personasNone');
      fillName('Sem persona');
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
      fireEvent.click(screen.getByTestId('api-key-all-personas'));
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        { name: 'Sem persona', personaIds: null, approvalMode: 'approval' },
        expect.any(Object),
      );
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
      expect(screen.getByTestId('api-key-requires-approval')).toBeDisabled();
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
      mockKeys([keyItem('key-1', 'Todas', { personaIds: null })]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent('apiKeys.scopeAll');
    });

    it('shows the no-personas scope for a key scoped to nobody', () => {
      mockKeys([keyItem('key-1', 'Vazia', { personaIds: [] })]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent('apiKeys.scopeNone');
    });

    it('shows the named personas for a scoped key', () => {
      mockKeys([keyItem('key-1', 'Legada', { personaIds: ['persona-a'] })]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent(
        'apiKeys.scopeSome:{"count":1,"names":"Ana"}',
      );
    });

    it('counts scoped personas even when their names have not loaded', () => {
      mockPersonas([]);
      mockKeys([keyItem('key-1', 'Legada', { personaIds: ['persona-a', 'persona-b'] })]);
      render(<ApiKeysSection />);
      expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent(
        'apiKeys.scopeSome:{"count":2,"names":""}',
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
    it('opens an edit form prefilled with the name, personas and mode of the key', () => {
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByText('apiKeys.editTitle')).toBeInTheDocument();
      expect(screen.getByTestId('api-key-name-input')).toHaveValue('Agente');
      expect(screen.getByTestId('api-key-persona-check-persona-a')).toBeChecked();
      expect(screen.getByTestId('api-key-persona-check-persona-b')).toBeChecked();
      expect(screen.getByTestId('api-key-requires-approval')).toBeChecked();
    });

    it('opens the ticked personas and yolo mode of an unrestricted key', () => {
      mockKeys([keyItem('key-1', 'Yolo', { personaIds: null, approvalMode: 'yolo' })]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByTestId('api-key-persona-check-persona-a')).not.toBeChecked();
      expect(screen.getByTestId('api-key-persona-check-persona-b')).not.toBeChecked();
      expect(screen.getByTestId('api-key-all-personas')).toBeChecked();
      expect(screen.getByTestId('api-key-requires-approval')).not.toBeChecked();
    });

    it('saves the changed name, personas and mode, then closes the form', () => {
      const mutate = mockUpdate();
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      fillName('Renomeada');
      grantPersona('persona-b');
      fireEvent.click(screen.getByTestId('api-key-requires-approval'));
      fireEvent.click(screen.getByTestId('save-api-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        { id: 'key-1', name: 'Renomeada', personaIds: ['persona-a'], approvalMode: 'yolo' },
        expect.any(Object),
      );
      expect(screen.queryByTestId('edit-api-key-form')).not.toBeInTheDocument();
    });

    it('blocks saving a blank persona selection until all personas is turned on', () => {
      const mutate = mockUpdate();
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      grantPersona('persona-a');
      grantPersona('persona-b');
      expect(screen.getByTestId('save-api-key-btn')).toBeDisabled();
      fireEvent.click(screen.getByTestId('api-key-all-personas'));
      fireEvent.click(screen.getByTestId('save-api-key-btn'));
      expect(mutate).toHaveBeenCalledWith(
        { id: 'key-1', name: 'Agente', personaIds: null, approvalMode: 'approval' },
        expect.any(Object),
      );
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

describe('ApiKeysSection persona scope details', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKeys([]);
    mockPersonas(PERSONAS);
    mockCreate();
    mockUpdate();
    mockRevoke();
  });

  function mockWaitingCreate(): ReturnType<typeof vi.fn> {
    const mutate = vi.fn();
    vi.mocked(useCreateApiKeyMutation).mockReturnValue({ mutate, reset: vi.fn(), isPending: false, isError: false } as never);
    return mutate;
  }

  it('creates a yolo key when the approval switch is turned off', () => {
    const mutate = mockCreate();
    render(<ApiKeysSection />);
    openCreate();
    fillName('Autopilot');
    fireEvent.click(screen.getByTestId('api-key-all-personas'));
    fireEvent.click(screen.getByTestId('api-key-requires-approval'));
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      { name: 'Autopilot', personaIds: null, approvalMode: 'yolo' },
      expect.any(Object),
    );
  });

  it('checks only the ticked persona and leaves the other unchecked', () => {
    render(<ApiKeysSection />);
    openCreate();
    grantPersona('persona-a');
    expect(screen.getByTestId('api-key-persona-check-persona-a')).toBeChecked();
    expect(screen.getByTestId('api-key-persona-check-persona-b')).not.toBeChecked();
  });

  it('unticks a persona and keeps the other one ticked', () => {
    const mutate = mockCreate();
    render(<ApiKeysSection />);
    openCreate();
    fillName('Uma persona');
    grantPersona('persona-a');
    grantPersona('persona-b');
    grantPersona('persona-a');
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      { name: 'Uma persona', personaIds: ['persona-b'], approvalMode: 'approval' },
      expect.any(Object),
    );
  });

  it('shows the approval mode hint inside the dialog', () => {
    render(<ApiKeysSection />);
    openCreate();
    expect(screen.getByTestId('api-key-approval-mode')).toHaveTextContent('apiKeys.approvalModeHint');
  });

  it('labels a standard persona apart from an AI persona', () => {
    render(<ApiKeysSection />);
    openCreate();
    expect(screen.getByText('apiKeys.personaAi')).toBeInTheDocument();
    expect(screen.getByText('apiKeys.personaStandard')).toBeInTheDocument();
  });

  it('disables the submit until a name and a persona scope are chosen', () => {
    render(<ApiKeysSection />);
    openCreate();
    expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    fillName('Agente');
    expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    grantPersona('persona-a');
    expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
  });

  it('keeps the create dialog open until the mutation resolves', () => {
    mockWaitingCreate();
    render(<ApiKeysSection />);
    openCreate();
    fillName('Pendente');
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(screen.getByTestId('create-api-key-form')).toBeInTheDocument();
    expect(screen.queryByTestId('raw-api-key-value')).not.toBeInTheDocument();
  });

  it('keeps the persona scope while the approval switch is toggled', () => {
    const mutate = mockCreate();
    render(<ApiKeysSection />);
    openCreate();
    fillName('Escopo');
    grantPersona('persona-a');
    fireEvent.click(screen.getByTestId('api-key-requires-approval'));
    fireEvent.click(screen.getByTestId('api-key-requires-approval'));
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      { name: 'Escopo', personaIds: ['persona-a'], approvalMode: 'approval' },
      expect.any(Object),
    );
  });

  it('shows the create error without disabling the submit', () => {
    mockCreate({ isError: true });
    render(<ApiKeysSection />);
    openCreate();
    fillName('Falha');
    grantPersona('persona-a');
    expect(screen.getByTestId('create-api-key-error')).toBeInTheDocument();
    expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
  });

  it('marks and unmarks the persona card border with the checkbox', () => {
    render(<ApiKeysSection />);
    openCreate();
    grantPersona('persona-a');
    expect(screen.getByTestId('api-key-persona-persona-a').className).toContain('border-brand');
    grantPersona('persona-a');
    expect(screen.getByTestId('api-key-persona-persona-a').className).not.toContain('border-brand');
  });

  it('opens the edit form with its own subtitle', () => {
    mockKeys([keyItem('key-1', 'Agente')]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
    expect(screen.getByText('apiKeys.editSubtitle')).toBeInTheDocument();
  });

  it('edits only the approval mode and keeps the name and personas', () => {
    const mutate = mockUpdate();
    mockKeys([keyItem('key-1', 'Agente')]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
    fireEvent.click(screen.getByTestId('api-key-requires-approval'));
    fireEvent.click(screen.getByTestId('save-api-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      { id: 'key-1', name: 'Agente', personaIds: ['persona-a', 'persona-b'], approvalMode: 'yolo' },
      expect.any(Object),
    );
  });

  it('saves the untouched scope when the persona list fails to load', () => {
    const mutate = mockUpdate();
    mockPersonas([], true);
    mockKeys([keyItem('key-1', 'Agente')]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
    expect(screen.getByTestId('api-key-personas-none')).toHaveTextContent('apiKeys.personasLoadError');
    fireEvent.click(screen.getByTestId('save-api-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      { id: 'key-1', name: 'Agente', personaIds: ['persona-a', 'persona-b'], approvalMode: 'approval' },
      expect.any(Object),
    );
  });

  it('blocks saving an unrestricted key with all personas off and no persona to tick', () => {
    mockUpdate();
    mockPersonas([]);
    mockKeys([keyItem('key-1', 'Agente', { personaIds: null })]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
    expect(screen.getByTestId('api-key-all-personas')).toBeChecked();
    expect(screen.getByTestId('save-api-key-btn')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('api-key-all-personas'));
    expect(screen.getByTestId('save-api-key-btn')).toBeDisabled();
  });

  it('blocks creating a key when the persona list fails to load', () => {
    mockCreate();
    mockPersonas([], true);
    render(<ApiKeysSection />);
    openCreate();
    fillName('Agente');
    expect(screen.getByTestId('api-key-personas-none')).toHaveTextContent('apiKeys.personasLoadError');
    expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
  });

  it('closes the edit dialog on escape without saving', () => {
    const mutate = mockUpdate();
    mockKeys([keyItem('key-1', 'Agente')]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
    fillName('Descartada');
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByTestId('edit-api-key-form')).not.toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('counts every key, revoked ones included', () => {
    mockKeys([keyItem('key-1', 'Ativa'), keyItem('key-2', 'Revogada', { revokedAt: '2026-09-20T10:00:00.000Z' })]);
    render(<ApiKeysSection />);
    expect(screen.getByTestId('manage-keys')).toHaveTextContent('(2)');
  });
});
