import { describe, expect, it, vi } from 'vitest';

const noteSignedInActivity = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/dispatch/activity-layout', () => ({ noteSignedInActivity }));

import { UserActivitySignal } from '../user-activity-signal';

describe('UserActivitySignal', () => {
  it('notes the signed-in activity once per layout render and renders nothing', async () => {
    await expect(UserActivitySignal()).resolves.toBeNull();
    expect(noteSignedInActivity).toHaveBeenCalledTimes(1);
  });
});
