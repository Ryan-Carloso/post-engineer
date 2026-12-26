import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const onUserActivity = vi.hoisted(() => vi.fn(async () => undefined));
const getUser = vi.fn();
const readAccessWindow = vi.fn();
const readMonthlyPublishedPosts = vi.fn();
const serviceClient = { tag: 'service' };

vi.mock('server-only', () => ({}));
vi.mock('@/lib/dispatch/user-activity', () => ({ onUserActivity }));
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
  vi.stubEnv('SELF_HOSTED', '');
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  readAccessWindow.mockResolvedValue({ accessUntil: '2099-01-01T00:00:00+00:00' });
  readMonthlyPublishedPosts.mockResolvedValue(37);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('readPublishUsage', () => {
  it('returns the access window, the month count and the beta limit of the signed-in user', async () => {
    await expect(readPublishUsage()).resolves.toEqual({
      success: true,
      usage: { accessUntil: '2099-01-01T00:00:00+00:00', publishedThisMonth: 37, monthlyLimit: 1000 },
    });
    expect(readAccessWindow).toHaveBeenCalledWith(serviceClient, 'user-1');
    expect(readMonthlyPublishedPosts).toHaveBeenCalledWith(serviceClient, 'user-1');
  });

  it('reports no monthly limit when SELF_HOSTED is exactly true', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    await expect(readPublishUsage()).resolves.toMatchObject({
      success: true,
      usage: { publishedThisMonth: 37, monthlyLimit: null },
    });
  });

  it('keeps the beta limit when SELF_HOSTED is anything else', async () => {
    vi.stubEnv('SELF_HOSTED', 'false');
    await expect(readPublishUsage()).resolves.toMatchObject({
      success: true,
      usage: { monthlyLimit: 1000 },
    });
  });

  it('returns no usage and reads nothing without a session', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { message: 'Auth session missing!' } });
    await expect(readPublishUsage()).resolves.toEqual({ success: true, usage: null });
    expect(readAccessWindow).not.toHaveBeenCalled();
    expect(onUserActivity).not.toHaveBeenCalled();
  });

  it('notes the activity of the signed-in user, even when the usage read fails', async () => {
    readAccessWindow.mockRejectedValue(new Error('down'));
    await expect(readPublishUsage()).resolves.toMatchObject({ success: false });
    expect(onUserActivity).toHaveBeenCalledExactlyOnceWith('user-1');
  });

  it('does not wait for the activity hook before answering', async () => {
    onUserActivity.mockImplementationOnce(() => new Promise<undefined>(() => undefined));
    await expect(readPublishUsage()).resolves.toMatchObject({ success: true, usage: { publishedThisMonth: 37 } });
  });

  it('logs and reports a failure when the month count cannot be read', async () => {
    const cause = new Error('monthly post count failed: down');
    readMonthlyPublishedPosts.mockRejectedValue(cause);
    await expect(readPublishUsage()).resolves.toEqual({ success: false, error: 'publish usage unavailable' });
    expect(logger.error).toHaveBeenCalledWith('[access] could not read the publish usage', cause, { user_id: 'user-1' });
  });
});
