import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('../oauth-flow', () => ({ useOAuthFlow: vi.fn() }));

import { usePinterestBoardDialog } from '@/lib/pinterest-boards';
import { useOAuthFlow } from '../oauth-flow';
import { usePinterestOAuth } from '../pinterest-handler';

beforeEach(() => usePinterestBoardDialog.getState().close());

function finishConnecting(account: unknown): void {
  renderHook(() => usePinterestOAuth());
  vi.mocked(useOAuthFlow).mock.lastCall?.[0].onSuccess?.({ account });
}

describe('usePinterestOAuth', () => {
  it('asks for the board of the account that was just connected', () => {
    finishConnecting({ providerAccountId: 'pin1' });
    expect(usePinterestBoardDialog.getState().request).toEqual({ accountId: 'pin1', onlyIfMissing: true });
  });

  it.each([undefined, null, {}, { providerAccountId: 7 }])('stays closed when the popup returns %j', (account) => {
    finishConnecting(account);
    expect(usePinterestBoardDialog.getState().request).toBeNull();
  });
});
