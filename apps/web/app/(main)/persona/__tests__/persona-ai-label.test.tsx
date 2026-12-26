import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: 'pt', setLocale: () => undefined, t: (key: string) => key }),
}));

import { usePersonaStore } from '@/lib/store';
import { PersonaAiLabelField } from '../persona-ai-label-field';

describe('persona AI label switch', () => {
  beforeEach(() => {
    usePersonaStore.getState().resetForm();
  });

  it('starts off and turns the persona AI label on when toggled', () => {
    render(<PersonaAiLabelField />);
    const toggle = screen.getByRole('switch', { name: 'personas.aiLabelLabel' });
    expect(screen.getByText('personas.aiLabelHint')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(usePersonaStore.getState().aiLabel).toBe(true);
  });

  it('reflects a persona loaded with the AI label on', () => {
    usePersonaStore.getState().setAiLabel(true);
    render(<PersonaAiLabelField />);
    expect(screen.getByRole('switch', { name: 'personas.aiLabelLabel' })).toHaveAttribute('aria-checked', 'true');
  });

  it('sends aiLabel in create and edit form data', () => {
    usePersonaStore.getState().setAiLabel(true);
    expect(usePersonaStore.getState().buildPersonaFormData().get('aiLabel')).toBe('true');
    expect(usePersonaStore.getState().buildPersonaEditFormData().get('aiLabel')).toBe('true');
  });
});
