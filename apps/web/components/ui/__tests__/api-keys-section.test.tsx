import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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

function mockKeys(keys: unknown[]): void {
  vi.mocked(useApiKeysQuery).mockReturnValue({ data: keys, isLoading: false, isError: false } as never);
}

function mockCreate(): ReturnType<typeof vi.fn> {
  const mutate = vi.fn((_vars: unknown, options?: { onSuccess?: (result: unknown) => void }) => {
    options?.onSuccess?.({ id: 'key-new', name: 'created', key: SECRET });
  });
  vi.mocked(useCreateApiKeyMutation).mockReturnValue({ mutate, reset: vi.fn(), isPending: false, isError: false } as never);
  return mutate;
}

describe('ApiKeysSection permissions dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKeys([]);
    vi.mocked(usePersonasQuery).mockReturnValue({ data: PERSONAS, isError: false } as never);
    mockCreate();
    vi.mocked(useUpdateApiKeyMutation).mockReturnValue({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false } as never);
    vi.mocked(useRevokeApiKeyMutation).mockReturnValue({ mutate: vi.fn(), isPending: false, isError: false } as never);
  });

  it('opens a dialog titled for a new key and lists the real personas', () => {
    render(<ApiKeysSection />);
    expect(screen.queryByTestId('create-api-key-form')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('open-create-api-key'));
    expect(screen.getByText('apiKeys.createTitle')).toBeInTheDocument();
    expect(screen.getByText('apiKeys.createSubtitle')).toBeInTheDocument();
    expect(screen.getByTestId('api-key-name-input')).toHaveAttribute('placeholder', 'apiKeys.namePlaceholder');
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText('Bia')).toBeInTheDocument();
    expect(screen.getByText('apiKeys.personaAi')).toBeInTheDocument();
  });

  it('grants a persona with script and upload on, and warns when approve is turned on', () => {
    const mutate = mockCreate();
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByTestId('open-create-api-key'));
    fireEvent.change(screen.getByTestId('api-key-name-input'), { target: { value: '  Integração  ' } });
    expect(screen.getByTestId('submit-create-key-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('api-key-persona-check-persona-a'));
    expect(screen.getByTestId('api-key-persona-persona-a').className).toContain('border-brand');
    expect(screen.getByTestId('api-key-scope-scripts:create')).toBeChecked();
    expect(screen.getByTestId('api-key-scope-videos:upload')).toBeChecked();
    expect(screen.getByTestId('api-key-scope-approve')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('api-key-scope-approve'));
    expect(screen.getByTestId('api-key-autopilot-warning')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('submit-create-key-btn'));
    expect(mutate).toHaveBeenCalledWith(
      {
        name: 'Integração',
        personas: [{ personaId: 'persona-a', scopes: ['scripts:create', 'videos:upload', 'approve'] }],
      },
      expect.any(Object),
    );
  });

  it('shows each key persona as manual or automatic', () => {
    mockKeys([
      {
        id: 'key-1',
        name: 'Agente',
        keyPrefix: 'pe_live_test...',
        personaIds: ['persona-a', 'persona-b'],
        approvalMode: 'approval',
        personaPermissions: [
          { personaId: 'persona-a', scopes: ['scripts:create', 'videos:upload'] },
          { personaId: 'persona-b', scopes: ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'] },
        ],
        createdAt: '2026-09-18T10:00:00.000Z',
        lastUsedAt: null,
        revokedAt: null,
      },
    ]);
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByText('apiKeys.manageTitle'));
    expect(screen.getByTestId('api-key-scope-key-1')).toHaveTextContent('Ana: apiKeys.accessManual · Bia: apiKeys.accessAutomatic');
  });

  it('keeps the empty state when there are no keys', () => {
    render(<ApiKeysSection />);
    fireEvent.click(screen.getByText('apiKeys.manageTitle'));
    expect(screen.getByTestId('api-keys-empty-state')).toBeInTheDocument();
  });
});
