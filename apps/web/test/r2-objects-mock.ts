import { vi } from 'vitest';

export function r2ObjectsMock() {
  return {
    deleteR2Object: vi.fn(async () => undefined),
    getR2Object: vi.fn(async () => null),
    headR2Object: vi.fn(async () => null),
    presignR2Put: vi.fn(),
    putR2Object: vi.fn(async () => undefined),
    readR2ObjectStart: vi.fn(),
  };
}
