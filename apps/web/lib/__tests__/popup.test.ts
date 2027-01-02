import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  OAUTH_POPUP_RESULT_STORAGE_KEY,
  OAuthError,
  oauthPopupFlowId,
  oauthPopupFlowIdFromUrl,
  toOAuthErrorMessage,
  openIsolatedOAuthPopup,
  openOAuthPopup,
  waitForOAuthPopup,
} from '@/lib/oauth/popup';
import type { TranslateFunction } from '@/lib/oauth/popup';

const t: TranslateFunction = (key, vars) =>
  vars ? `${key}:${JSON.stringify(vars)}` : key;

describe('oauth/popup', () => {
  it('OAuthError carrega code e detail', () => {
    const err = new OAuthError('popup-blocked', 'bloqueado');
    expect(err.name).toBe('OAuthError');
    expect(err.code).toBe('popup-blocked');
    expect(err.detail).toBe('bloqueado');
    expect(err.message).toBe('popup-blocked');
    expect(err.diagnostics).toBeUndefined();
  });

  it('OAuthError carries popup diagnostics when provided', () => {
    const diagnostics = {
      elapsed_ms: 3200,
      flow_id_present: true,
      mirror_present: false,
      mirror_flow_match: false,
      mirror_fresh: false,
      mirror_payload_type: null,
    };
    const err = new OAuthError('popup-closed', undefined, diagnostics);
    expect(err.diagnostics).toEqual(diagnostics);
  });

  it('toOAuthErrorMessage prioriza o detail', () => {
    expect(toOAuthErrorMessage(new OAuthError('oauth-failed', 'detalhe'), t)).toBe('detalhe');
  });

  it('toOAuthErrorMessage translates each code', () => {
    expect(toOAuthErrorMessage(new OAuthError('start-failed'), t)).toBe('oauth.startFailed');
    expect(toOAuthErrorMessage(new OAuthError('popup-blocked'), t)).toBe('oauth.popupBlocked');
    expect(toOAuthErrorMessage(new OAuthError('popup-closed'), t)).toBe('oauth.popupClosed');
    expect(toOAuthErrorMessage(new OAuthError('oauth-failed'), t)).toBe('oauth.failed');
  });

  it('toOAuthErrorMessage uses a generic fallback for common errors', () => {
    expect(toOAuthErrorMessage(new Error('qualquer'), t)).toBe('oauth.failed');
    expect(toOAuthErrorMessage('string', t)).toBe('oauth.failed');
  });

  describe('openOAuthPopup', () => {
    const openMock = vi.fn();

    beforeEach(() => {
      openMock.mockReset();
      vi.stubGlobal('window', {
        innerWidth: 1200,
        innerHeight: 900,
        open: openMock,
        location: { origin: 'http://localhost' },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('abre janela centralizada', () => {
      const fakeWindow = { closed: false, close: vi.fn() };
      openMock.mockReturnValue(fakeWindow);

      const popup = openOAuthPopup('http://auth', 'oauth');

      expect(popup).toBe(fakeWindow);
      expect(openMock).toHaveBeenCalledWith(
        'http://auth',
        'oauth',
        'width=600,height=700,left=300,top=100,scrollbars=yes,resizable=yes'
      );
    });

    it('removes the way back to the app before it goes to a server that the user typed', () => {
      const steps: string[] = [];
      const fakeWindow = {
        closed: false,
        close: vi.fn(),
        location: { replace: vi.fn((url: string) => steps.push(`go ${url}`)) },
        set opener(value: unknown) {
          steps.push(`opener ${String(value)}`);
        },
      };
      openMock.mockReturnValue(fakeWindow);

      const popup = openIsolatedOAuthPopup('https://server.example/oauth/authorize');

      expect(popup).toBe(fakeWindow);
      expect(openMock).toHaveBeenCalledWith(
        'about:blank',
        '_blank',
        'width=600,height=700,left=300,top=100,scrollbars=yes,resizable=yes'
      );
      expect(steps).toEqual(['opener null', 'go https://server.example/oauth/authorize']);
    });

    it('returns null when the popup blocker prevents the isolated window', () => {
      openMock.mockReturnValue(null);
      expect(openIsolatedOAuthPopup('https://server.example/oauth/authorize')).toBeNull();
    });

    it('returns null when the popup blocker prevents the window', () => {
      openMock.mockReturnValue(null);
      expect(openOAuthPopup('http://auth', 'oauth')).toBeNull();
    });
  });

  describe('waitForOAuthPopup', () => {
    let listeners: ((event: MessageEvent) => void)[];
    let fakePopup: { closed: boolean; close: () => void };
    let storage: Map<string, string>;

    function dispatch(event: Partial<MessageEvent>): void {
      for (const listener of listeners) {
        listener(event as MessageEvent);
      }
    }

    beforeEach(() => {
      listeners = [];
      storage = new Map();
      fakePopup = { closed: false, close: vi.fn() };
      vi.stubGlobal('window', {
        innerWidth: 1200,
        innerHeight: 900,
        open: vi.fn(),
        location: { origin: 'http://localhost' },
        localStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => {
            storage.set(key, value);
          },
          removeItem: (key: string) => {
            storage.delete(key);
          },
        },
        addEventListener: (_: string, handler: (event: MessageEvent) => void) => {
          listeners.push(handler);
        },
        removeEventListener: vi.fn(),
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('resolves on a success message and closes the popup', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
      });

      dispatch({ origin: 'http://localhost', data: { type: 'oauth:success' } });
      await expect(promise).resolves.toEqual({ type: 'oauth:success' });
      expect(fakePopup.close).toHaveBeenCalled();
    });

    it('closes and resolves even when onSuccess throws', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
        onSuccess: () => {
          throw new Error('boom');
        },
      });

      expect(() => dispatch({ origin: 'http://localhost', data: { type: 'oauth:success' } })).toThrow('boom');
      await expect(promise).resolves.toEqual({ type: 'oauth:success' });
      expect(fakePopup.close).toHaveBeenCalled();
    });

    it('invokes onSuccess once when a success result is delivered twice', async () => {
      const onSuccess = vi.fn();
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
        flowId: 'flow-1',
        onSuccess,
      });

      dispatch({ origin: 'http://localhost', data: { type: 'oauth:success' } });
      dispatch({ origin: 'http://localhost', data: { type: 'oauth:success' } });

      await expect(promise).resolves.toEqual({ type: 'oauth:success' });
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    it('rejects with the detail in the error message', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
      });

      dispatch({
        origin: 'http://localhost',
        data: { type: 'oauth:error', error: 'it failed anyway' },
      });

      await expect(promise).rejects.toMatchObject({
        code: 'oauth-failed',
        detail: 'it failed anyway',
      });
      expect(fakePopup.close).toHaveBeenCalled();
    });

    it('keeps the provider code carried by an error message', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
      });

      dispatch({
        origin: 'http://localhost',
        data: { type: 'oauth:error', error: 'failed', code: 'MASTODON_OAUTH_FAILED' },
      });

      await expect(promise).rejects.toMatchObject({
        code: 'oauth-failed',
        detail: 'failed',
        providerCode: 'MASTODON_OAUTH_FAILED',
      });
    });

    it('resolves with the full success payload', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
      });
      const payload = { type: 'oauth:success', account: { provider: 'mastodon', acct: 'ana@mastodon.social' } };

      dispatch({ origin: 'http://localhost', data: payload });

      await expect(promise).resolves.toEqual(payload);
    });

    it('ignora mensagens de outra origem', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
      });

      dispatch({ origin: 'http://evil', data: { type: 'oauth:success' } });

      const outcome = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
      expect(outcome).toBe('pending');
    });

    it('ignores a null message', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
      });

      dispatch({ origin: 'http://localhost', data: null });

      const outcome1 = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
      expect(outcome1).toBe('pending');
    });

    it('ignora tipos desconhecidos', async () => {
      const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
        successType: 'oauth:success',
        errorType: 'oauth:error',
      });

      dispatch({ origin: 'http://localhost', data: { type: 'other' } });

      const outcome = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
      expect(outcome).toBe('pending');
    });

    it('rejects with popup-closed and diagnostics after the grace period when the window closes with no result', async () => {
      vi.useFakeTimers();
      try {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
          successType: 'oauth:success',
          errorType: 'oauth:error',
          flowId: 'flow-1',
        });
        let settled = false;
        void promise.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );

        fakePopup.closed = true;
        vi.advanceTimersByTime(1100);
        await Promise.resolve();
        expect(settled).toBe(false);

        vi.advanceTimersByTime(2500);

        await expect(promise).rejects.toMatchObject({
          code: 'popup-closed',
          diagnostics: {
            flow_id_present: true,
            mirror_present: false,
            mirror_flow_match: false,
            mirror_fresh: false,
            mirror_payload_type: null,
          },
        });
        const err = await promise.catch((caught: unknown) => caught);
        expect(err).toBeInstanceOf(OAuthError);
        expect((err as OAuthError).diagnostics?.elapsed_ms).toBeGreaterThanOrEqual(2000);
      } finally {
        vi.useRealTimers();
      }
    });

    it('still resolves from a late success message during the closed grace period', async () => {
      vi.useFakeTimers();
      try {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
          successType: 'oauth:success',
          errorType: 'oauth:error',
          flowId: 'flow-1',
        });

        fakePopup.closed = true;
        vi.advanceTimersByTime(300);
        dispatch({ origin: 'http://localhost', data: { type: 'oauth:success' } });

        await expect(promise).resolves.toEqual({ type: 'oauth:success' });
      } finally {
        vi.useRealTimers();
      }
    });

    describe('result mirrored through localStorage (COOP-severed opener)', () => {
      function dispatchStorage(storageEvent: { key?: string | null; newValue?: string | null }): void {
        for (const listener of listeners) {
          listener(storageEvent as unknown as MessageEvent);
        }
      }

      function storedResult(
        payload: Record<string, unknown>,
        at: number = Date.now(),
        flowId: string | null = 'flow-1'
      ): string {
        return JSON.stringify({ at, flowId, payload });
      }

      const mirrorOptions = {
        successType: 'oauth:success',
        errorType: 'oauth:error',
        flowId: 'flow-1',
      };

      it('resolves on a fresh success result written by the callback page', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({ type: 'oauth:success' }),
        });

        await expect(promise).resolves.toEqual({ type: 'oauth:success' });
        expect(fakePopup.close).toHaveBeenCalled();
      });

      it('rejects with the detail on a fresh error result', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({ type: 'oauth:error', error: 'callback failed' }),
        });

        await expect(promise).rejects.toMatchObject({
          code: 'oauth-failed',
          detail: 'callback failed',
        });
        expect(fakePopup.close).toHaveBeenCalled();
      });

      it('keeps the provider code of a mirrored error result', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({
            type: 'oauth:error',
            error: 'callback failed',
            code: 'MASTODON_HOST_BLOCKED',
          }),
        });

        await expect(promise).rejects.toMatchObject({
          code: 'oauth-failed',
          detail: 'callback failed',
          providerCode: 'MASTODON_HOST_BLOCKED',
        });
        expect(fakePopup.close).toHaveBeenCalled();
      });

      it('resolves with the mirrored success payload', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);
        const payload = { type: 'oauth:success', account: { provider: 'mastodon', acct: 'ana@mastodon.social' } };

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult(payload),
        });

        await expect(promise).resolves.toEqual(payload);
        expect(fakePopup.close).toHaveBeenCalled();
      });

      it('ignores a result from an earlier flow', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({ type: 'oauth:success' }, Date.now() - 10_000),
        });

        const outcome = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
        expect(outcome).toBe('pending');
      });

      it('ignores other storage keys and malformed values', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

        dispatchStorage({ key: 'unrelated-key', newValue: storedResult({ type: 'oauth:success' }) });
        dispatchStorage({ key: OAUTH_POPUP_RESULT_STORAGE_KEY, newValue: 'not-json' });
        dispatchStorage({ key: OAUTH_POPUP_RESULT_STORAGE_KEY, newValue: 'null' });
        dispatchStorage({ key: OAUTH_POPUP_RESULT_STORAGE_KEY, newValue: '"just-a-string"' });
        dispatchStorage({ key: OAUTH_POPUP_RESULT_STORAGE_KEY, newValue: '42' });
        dispatchStorage({ key: OAUTH_POPUP_RESULT_STORAGE_KEY, newValue: storedResult({ type: 'other' }) });

        const outcome = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
        expect(outcome).toBe('pending');
      });

      it('ignores a fresh result from a concurrent flow, then settles on its own', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({ type: 'oauth:success' }, Date.now(), 'flow-2'),
        });

        const outcome = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
        expect(outcome).toBe('pending');
        expect(fakePopup.close).not.toHaveBeenCalled();

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({ type: 'oauth:success' }),
        });

        await expect(promise).resolves.toEqual({ type: 'oauth:success' });
        expect(fakePopup.close).toHaveBeenCalled();
      });

      it('ignores a mirrored result with no flow identifier', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({ type: 'oauth:success' }, Date.now(), null),
        });

        const outcome = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
        expect(outcome).toBe('pending');
        expect(fakePopup.close).not.toHaveBeenCalled();
      });

      it('never settles from the mirror when the flow identifier is unknown', async () => {
        const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
          successType: 'oauth:success',
          errorType: 'oauth:error',
          flowId: null,
        });

        dispatchStorage({
          key: OAUTH_POPUP_RESULT_STORAGE_KEY,
          newValue: storedResult({ type: 'oauth:success' }),
        });

        const outcome = await Promise.race([promise, new Promise((r) => setTimeout(r, 20, 'pending'))]);
        expect(outcome).toBe('pending');
        expect(fakePopup.close).not.toHaveBeenCalled();
      });

      it('resolves from the stored mirror when the popup is already closed and the storage event was missed', async () => {
        vi.useFakeTimers();
        try {
          const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

          storage.set(
            OAUTH_POPUP_RESULT_STORAGE_KEY,
            storedResult({ type: 'oauth:success' }),
          );
          fakePopup.closed = true;
          vi.advanceTimersByTime(300);

          await expect(promise).resolves.toEqual({ type: 'oauth:success' });
        } finally {
          vi.useRealTimers();
        }
      });

      it('resolves from a mirror written during the closed grace period', async () => {
        vi.useFakeTimers();
        try {
          const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

          fakePopup.closed = true;
          vi.advanceTimersByTime(300);
          storage.set(
            OAUTH_POPUP_RESULT_STORAGE_KEY,
            storedResult({ type: 'oauth:success' }),
          );
          vi.advanceTimersByTime(300);

          await expect(promise).resolves.toEqual({ type: 'oauth:success' });
        } finally {
          vi.useRealTimers();
        }
      });

      it('rejects with the callback detail when the stored mirror holds an error and the popup closed', async () => {
        vi.useFakeTimers();
        try {
          const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

          storage.set(
            OAUTH_POPUP_RESULT_STORAGE_KEY,
            storedResult({ type: 'oauth:error', error: 'callback failed' }),
          );
          fakePopup.closed = true;
          vi.advanceTimersByTime(300);

          await expect(promise).rejects.toMatchObject({
            code: 'oauth-failed',
            detail: 'callback failed',
            diagnostics: {
              flow_id_present: true,
              mirror_present: true,
              mirror_flow_match: true,
              mirror_fresh: true,
              mirror_payload_type: 'oauth:error',
            },
          });
        } finally {
          vi.useRealTimers();
        }
      });

      it('still rejects popup-closed when the stored mirror is stale, and reports it in diagnostics', async () => {
        vi.useFakeTimers();
        try {
          const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

          storage.set(
            OAUTH_POPUP_RESULT_STORAGE_KEY,
            storedResult({ type: 'oauth:success' }, Date.now() - 10_000),
          );
          fakePopup.closed = true;
          vi.advanceTimersByTime(3600);

          await expect(promise).rejects.toMatchObject({
            code: 'popup-closed',
            diagnostics: {
              flow_id_present: true,
              mirror_present: true,
              mirror_flow_match: true,
              mirror_fresh: false,
              mirror_payload_type: 'oauth:success',
            },
          });
        } finally {
          vi.useRealTimers();
        }
      });

      it('still rejects popup-closed when the stored mirror belongs to another flow', async () => {
        vi.useFakeTimers();
        try {
          const promise = waitForOAuthPopup(fakePopup as unknown as Window, mirrorOptions);

          storage.set(
            OAUTH_POPUP_RESULT_STORAGE_KEY,
            storedResult({ type: 'oauth:success' }, Date.now(), 'flow-2'),
          );
          fakePopup.closed = true;
          vi.advanceTimersByTime(3600);

          await expect(promise).rejects.toMatchObject({
            code: 'popup-closed',
            diagnostics: {
              flow_id_present: true,
              mirror_present: true,
              mirror_flow_match: false,
              mirror_fresh: true,
              mirror_payload_type: 'oauth:success',
            },
          });
        } finally {
          vi.useRealTimers();
        }
      });

      it('still rejects popup-closed from the stored mirror when the flow identifier is unknown', async () => {
        vi.useFakeTimers();
        try {
          const promise = waitForOAuthPopup(fakePopup as unknown as Window, {
            successType: 'oauth:success',
            errorType: 'oauth:error',
            flowId: null,
          });

          storage.set(
            OAUTH_POPUP_RESULT_STORAGE_KEY,
            storedResult({ type: 'oauth:success' }),
          );
          fakePopup.closed = true;
          vi.advanceTimersByTime(3600);

          await expect(promise).rejects.toMatchObject({
            code: 'popup-closed',
            diagnostics: {
              flow_id_present: false,
              mirror_present: true,
              mirror_flow_match: false,
              mirror_fresh: true,
              mirror_payload_type: 'oauth:success',
            },
          });
        } finally {
          vi.useRealTimers();
        }
      });
    });
  });

  describe('oauthPopupFlowId', () => {
    it('is the SHA-256 of the state, stable and distinct across states', async () => {
      await expect(oauthPopupFlowId('state-a')).resolves.toBe(
        'c73b6af0dd2d6e3bbbf2e513983243c41bf734cbf7c7bc9ee67d4e3123e5faaa'
      );
      await expect(oauthPopupFlowId('state-b')).resolves.not.toBe(
        'c73b6af0dd2d6e3bbbf2e513983243c41bf734cbf7c7bc9ee67d4e3123e5faaa'
      );
    });

    it('derives the flow id from the state param of the authorization url', async () => {
      const authUrl = 'https://provider.example/oauth?client_id=x&state=state-a&scope=y';
      await expect(oauthPopupFlowIdFromUrl(authUrl)).resolves.toBe(
        'c73b6af0dd2d6e3bbbf2e513983243c41bf734cbf7c7bc9ee67d4e3123e5faaa'
      );
    });

    it('returns null when the authorization url has no state', async () => {
      await expect(oauthPopupFlowIdFromUrl('https://provider.example/oauth?client_id=x')).resolves.toBeNull();
      await expect(oauthPopupFlowIdFromUrl('https://provider.example/oauth?state=')).resolves.toBeNull();
      await expect(oauthPopupFlowIdFromUrl('not a url')).resolves.toBeNull();
    });
  });
});
