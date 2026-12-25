import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePersonaStore } from '@/lib/store';

const list = vi.hoisted(() => ({ data: [] as { id: string; name: string; photoUrl?: string }[] }));

vi.mock('@/lib/api', () => ({ usePersonaListQuery: () => ({ data: list.data }) }));

import { usePersonaEditForm } from '../persona-form-parts';

describe('usePersonaEditForm result', () => {
  beforeEach(() => {
    usePersonaStore.getState().resetForm();
    list.data = [
      { id: 'p-1', name: 'Emma', photoUrl: 'https://cdn/emma.png?sig=1' },
      { id: 'p-2', name: 'Lucas' },
    ];
  });

  it('keeps the save result when the same persona is refetched', () => {
    const { rerender } = renderHook(() => usePersonaEditForm('p-1'));
    act(() => usePersonaStore.getState().setResult({ success: true }));
    list.data = [{ id: 'p-1', name: 'Emma B', photoUrl: 'https://cdn/emma.png?sig=2' }];
    rerender();
    expect(usePersonaStore.getState().name).toBe('Emma B');
    expect(usePersonaStore.getState().result).toEqual({ success: true });
  });

  it('clears the result when another persona is opened', () => {
    const { rerender } = renderHook((id: string) => usePersonaEditForm(id), { initialProps: 'p-1' });
    act(() => usePersonaStore.getState().setResult({ success: true }));
    rerender('p-2');
    expect(usePersonaStore.getState().result).toBeNull();
  });

  it('resets the form and store when navigating from an edited persona to create', () => {
    const { rerender, result } = renderHook((id: string | null) => usePersonaEditForm(id), {
      initialProps: 'p-1' as string | null,
    });
    act(() => {
      const store = usePersonaStore.getState();
      store.setName('Emma edit');
      store.setStoredPhotoUrl('https://cdn/emma.png');
      store.setAiLabel(true);
      store.setResult({ success: true });
    });
    expect(result.current.methods.getValues('name')).toBe('Emma');
    rerender(null);
    const store = usePersonaStore.getState();
    expect(store.name).toBe('');
    expect(store.storedPhotoUrl).toBeNull();
    expect(store.aiLabel).toBe(false);
    expect(store.result).toBeNull();
    expect(result.current.methods.getValues('name')).toBe('');
  });
});
