import { vi, type Mock } from 'vitest';

export interface FakeAnimation {
  onfinish: (() => void) | null;
  cancel: () => void;
}

export function enableMotion(reduced = false): { animate: Mock; animations: FakeAnimation[] } {
  const animations: FakeAnimation[] = [];
  const animate = vi.fn(() => {
    const animation: FakeAnimation = { onfinish: null, cancel: vi.fn() };
    animations.push(animation);
    return animation;
  });
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: reduced && query.includes('reduce'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  return { animate, animations };
}

export function disableMotion(): void {
  Reflect.deleteProperty(Element.prototype, 'animate');
  vi.unstubAllGlobals();
}
