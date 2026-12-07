import { describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));
vi.mock('next/navigation', () => navigation);

import PersonaKitStepPage from '../[step]/page';

describe('persona kit routes', () => {
  it('renders known steps and rejects unknown ones', async () => {
    await expect(PersonaKitStepPage({ params: Promise.resolve({ step: 'personalidade' }) })).resolves.toBeNull();
    await expect(PersonaKitStepPage({ params: Promise.resolve({ step: 'edit' }) })).rejects.toThrow('not-found');
  });
});
