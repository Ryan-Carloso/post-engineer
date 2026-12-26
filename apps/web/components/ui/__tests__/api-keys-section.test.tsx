import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ApiKeysSection from '@/components/ui/api-keys-section';

vi.mock('@/lib/api', () => ({
  useApiKeysQuery: vi.fn(),
  useCreateApiKeyMutation: vi.fn(),
  useRevokeApiKeyMutation: vi.fn(),
  useUpdateApiKeyMutation: vi.fn(),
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
  useRevokeApiKeyMutation,
  useUpdateApiKeyMutation,
} from '@/lib/api';

const SECRET = 'pe_live_abcdef1234567890abcdef1234567890';

function keyItem(id: string, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name,
    keyPrefix: 'pe_live_test...',
    createdAt: '2026-09-18T10:00:00.000Z',
    lastUsedAt: null,
    revokedAt: null,
    ...overrides,
  };
}

function mockKeys(keys: unknown[], options: { isLoading?: boolean; isError?: boolean } = {}): void {
  const settled = options.isLoading !== true && options.isError !== true;
  vi.mocked(useApiKeysQuery).mockReturnValue({
    data: settled ? keys : undefined,
    isLoading: options.isLoading ?? false,
    isError: options.isError ?? false,
  } as never);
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

describe('ApiKeysSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKeys([]);
    mockCreate();
    mockUpdate();
    mockRevoke();
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      writable: true,
      configurable: true,
    });
  });

  it('opens a dialog titled for a new key and says it reaches every persona', () => {
    render(<ApiKeysSection />);
    expect(screen.queryByTestId('create-api-key-form')).not.toBeInTheDocument();
    openCreate();
    expect(screen.getByText('apiKeys.createTitle')).toBeInTheDocument();
    expect(screen.getByText('apiKeys.createSubtitle')).toBeInTheDocument();
    expect(screen.getByTestId('api-key-name-input')).toHaveAttribute('placeholder', 'apiKeys.namePlaceholder');
    expect(screen.getByTestId('api-key-all-personas-note')).toHaveTextContent('apiKeys.allPersonasHint');
    expect(screen.queryByTestId('api-key-persona-check-persona-a')).not.toBeInTheDocument();
  });

  it('creates a key with the trimmed name only', () => {
    const mutate = mockCreate();
    render(<ApiKeysSection />);
    openCreate();
    fillName('  Integração  ');
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(mutate).toHaveBeenCalledWith({ name: 'Integração' }, expect.any(Object));
  });

  it('shows that every key reaches all personas', () => {
    mockKeys([keyItem('key-1', 'Agente'), keyItem('key-2', 'Outro')]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByText('apiKeys.manageTitle'));
    expect(screen.getByTestId('api-key-personas-key-1')).toHaveTextContent('apiKeys.allPersonas');
    expect(screen.getByTestId('api-key-personas-key-2')).toHaveTextContent('apiKeys.allPersonas');
  });


  describe('create form', () => {
    it('creates a key from the name alone, and blocks a blank name', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('   ');
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
      fillName('Integração');
      expect(screen.getByTestId('api-key-all-personas-note')).toHaveTextContent('apiKeys.allPersonasHint');
      expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(mutate).toHaveBeenCalledWith({ name: 'Integração' }, expect.any(Object));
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
      expect(screen.getByTestId('api-key-cancel')).toBeDisabled();
      expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    });

    it('closes the dialog on cancel without creating', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('Desisto');
      fireEvent.click(screen.getByTestId('api-key-cancel'));
      expect(screen.queryByTestId('create-api-key-form')).not.toBeInTheDocument();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('closes the dialog on escape without creating', () => {
      const mutate = mockCreate();
      render(<ApiKeysSection />);
      openCreate();
      fillName('Esc');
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
      fireEvent.click(screen.getByTestId('submit-create-key-btn'));
      expect(onKeyCreated).toHaveBeenCalledWith();
    });

    it('reopens a fresh form from "create another" and drops the shown secret', () => {
      render(<ApiKeysSection />);
      openCreate();
      fillName('Integração');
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

    it('never shows a false zero count while loading or after an error', () => {
      mockKeys([], { isLoading: true });
      const { rerender } = render(<ApiKeysSection />);
      expect(screen.getByTestId('manage-keys')).toHaveTextContent('(…)');
      expect(screen.getByTestId('manage-keys')).not.toHaveTextContent('(0)');
      mockKeys([], { isError: true });
      rerender(<ApiKeysSection />);
      expect(screen.getByTestId('manage-keys')).not.toHaveTextContent('(…)');
      expect(screen.getByTestId('manage-keys')).not.toHaveTextContent('(0)');
      mockKeys([]);
      rerender(<ApiKeysSection />);
      expect(screen.getByTestId('manage-keys')).toHaveTextContent('(0)');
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
    it('opens an edit form prefilled with the name and the all-personas note', () => {
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      expect(screen.getByText('apiKeys.editTitle')).toBeInTheDocument();
      expect(screen.getByTestId('api-key-name-input')).toHaveValue('Agente');
      expect(screen.getByTestId('api-key-all-personas-note')).toHaveTextContent('apiKeys.allPersonasHint');
    });

    it('saves the changed name, then closes the form', () => {
      const mutate = mockUpdate();
      mockKeys([keyItem('key-1', 'Agente')]);
      render(<ApiKeysSection />);
      fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
      fillName('Renomeada');
      fireEvent.click(screen.getByTestId('save-api-key-btn'));
      expect(mutate).toHaveBeenCalledWith({ id: 'key-1', name: 'Renomeada' }, expect.any(Object));
      expect(screen.queryByTestId('edit-api-key-form')).not.toBeInTheDocument();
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

describe('ApiKeysSection form details', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKeys([]);
    mockCreate();
    mockUpdate();
    mockRevoke();
  });

  function mockWaitingCreate(): ReturnType<typeof vi.fn> {
    const mutate = vi.fn();
    vi.mocked(useCreateApiKeyMutation).mockReturnValue({ mutate, reset: vi.fn(), isPending: false, isError: false } as never);
    return mutate;
  }

  it('disables the submit until a name is chosen', () => {
    render(<ApiKeysSection />);
    openCreate();
    expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    fillName('Agente');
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

  it('shows the create error without disabling the submit', () => {
    mockCreate({ isError: true });
    render(<ApiKeysSection />);
    openCreate();
    fillName('Falha');
    expect(screen.getByTestId('create-api-key-error')).toBeInTheDocument();
    expect(screen.getByTestId('submit-create-key-btn')).not.toBeDisabled();
  });

  it('opens the edit form with its own subtitle', () => {
    mockKeys([keyItem('key-1', 'Agente')]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByTestId('edit-key-btn-key-1'));
    expect(screen.getByText('apiKeys.editSubtitle')).toBeInTheDocument();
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
