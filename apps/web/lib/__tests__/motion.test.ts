import { afterEach, describe, expect, it, vi } from 'vitest';
import { motionEnabled, shake, wipeFrom } from '@/lib/motion';
import { disableMotion, enableMotion } from '@/test/enable-motion';

afterEach(() => {
  disableMotion();
  Reflect.deleteProperty(document, 'startViewTransition');
});

describe('motion helpers', () => {
  it('stays off without animation support or when the person asked for less motion', () => {
    expect(motionEnabled()).toBe(false);
    enableMotion(true);
    expect(motionEnabled()).toBe(false);
    enableMotion();
    expect(motionEnabled()).toBe(true);
  });

  it('shakes an element only while motion is on', () => {
    const { animate } = enableMotion(true);
    shake(document.createElement('input'));
    expect(animate).not.toHaveBeenCalled();
    const on = enableMotion();
    shake(null);
    expect(on.animate).not.toHaveBeenCalled();
    shake(document.createElement('input'));
    expect(on.animate).toHaveBeenCalledOnce();
  });

  it('applies the theme at once when the browser cannot wipe', () => {
    enableMotion();
    const apply = vi.fn();
    wipeFrom(document.createElement('button'), apply);
    expect(apply).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset.themeWipe).toBeUndefined();
  });

  it('spreads a circle from the button and cleans up afterwards', async () => {
    const { animate } = enableMotion();
    const apply = vi.fn();
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: (update: () => void) => {
        update();
        return { ready: Promise.resolve(), finished };
      },
    });
    wipeFrom(document.createElement('button'), apply);
    expect(apply).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset.themeWipe).toBe('');
    await Promise.resolve();
    expect(animate).toHaveBeenCalledWith(
      { clipPath: [expect.stringContaining('circle(0px'), expect.stringContaining('circle(')] },
      expect.objectContaining({ pseudoElement: '::view-transition-new(root)' }),
    );
    finish();
    await vi.waitFor(() => expect(document.documentElement.dataset.themeWipe).toBeUndefined());
  });
});
