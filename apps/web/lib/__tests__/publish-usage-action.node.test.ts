import { beforeEach, describe, expect, it, vi } from 'vitest';

const getUser = vi.fn();
const readAccessWindow = vi.fn();
const readMonthlyPublishedPosts = vi.fn();
const serviceClient = { tag: 'service' };

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(() => 'err-id') } }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser } }) }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => serviceClient }));
vi.mock('@/lib/access', () => ({
  readAccessWindow: (...args: unknown[]) => readAccessWindow(...args),
  readMonthlyPublishedPosts: (...args: unknown[]) => readMonthlyPublishedPosts(...args),
}));

import { readPublishUsage } from '../publish-usage-action';
import { logger } from '@/lib/logger';

beforeEach(() => {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  readAccessWindow.mockResolvedValue({ accessUntil: '2099-01-01T00:00:00+00:00', subscriptionStatus: 'beta' });
  readMonthlyPublishedPosts.mockResolvedValue(37);
});

describe('readPublishUsage', () => {
  it('returns the access window, the month count and the beta limit of the signed-in user', async () => {
    await expect(readPublishUsage()).resolves.toEqual({
      success: true,
      usage: { accessUntil: '2099-01-01T00:00:00+00:00', subscriptionStatus: 'beta', publishedThisMonth: 37, monthlyLimit: null },
    });
    expect(readAccessWindow).toHaveBeenCalledWith(serviceClient, 'user-1');
    expect(readMonthlyPublishedPosts).toHaveBeenCalledWith(serviceClient, 'user-1');
  });

  it('returns no usage and reads nothing without a session', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { message: 'Auth session missing!' } });
    await expect(readPublishUsage()).resolves.toEqual({ success: true, usage: null });
    expect(readAccessWindow).not.toHaveBeenCalled();
  });

  it('logs and reports a failure when the month count cannot be read', async () => {
    const cause = new Error('monthly post count failed: down');
    readMonthlyPublishedPosts.mockRejectedValue(cause);
    await expect(readPublishUsage()).resolves.toEqual({ success: false, error: 'publish usage unavailable' });
    expect(logger.error).toHaveBeenCalledWith('[access] could not read the publish usage', cause, { userId: 'user-1' });
  });
});
