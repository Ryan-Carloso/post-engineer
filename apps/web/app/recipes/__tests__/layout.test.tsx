import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(() => {
    throw new Error('the /recipes layout must not create a supabase server client');
  }),
}));

vi.mock('@/lib/self-hosted', () => ({
  isSelfHosted: () => true,
}));

vi.mock('@/components/session-gate', () => ({
  SessionGate: ({ selfHosted, children }: { selfHosted: boolean; children: React.ReactNode }) => (
    <div data-testid="session-gate" data-self-hosted={String(selfHosted)}>
      {children}
    </div>
  ),
}));

import RecipesLayout from '../layout';
import { createSupabaseServerClient } from '@/lib/supabase/server';

describe('/recipes layout', () => {
  it('renders the client session gate with the self-hosted flag', () => {
    render(<RecipesLayout><p>content</p></RecipesLayout>);
    const gate = screen.getByTestId('session-gate');
    expect(gate).toHaveAttribute('data-self-hosted', 'true');
    expect(gate).toContainElement(screen.getByText('content'));
  });

  it('never creates a supabase server client', () => {
    render(<RecipesLayout><p>content</p></RecipesLayout>);
    expect(vi.mocked(createSupabaseServerClient)).not.toHaveBeenCalled();
  });
});
