import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));

import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { useApiKeyConnect, useKeyConnect } from '../use-key-connect';

const fetchMock = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();

function setup(rejectedMessage?: (code: unknown) => string) {
  const onConnected = vi.fn();
  const hook = renderHook(() => useKeyConnect({
    endpoint: '/api/demo-connect',
    fields: (handle, secret) => ({ name: handle, key: secret }),
    failureMessage: 'failed',
    rejectedMessage,
    onConnected,
  }));
  return { hook, onConnected };
}

async function submit(hook: ReturnType<typeof setup>['hook'], handle: string, secret: string): Promise<void> {
  act(() => hook.result.current.show());
  act(() => hook.result.current.dialogProps.onHandleChange(handle));
  act(() => hook.result.current.dialogProps.onPasswordChange(secret));
  await act(async () => hook.result.current.dialogProps.onSubmit());
}

describe('useKeyConnect', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts the trimmed handle and the secret, then closes and reports success', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    const { hook, onConnected } = setup();
    await submit(hook, '  me  ', ' key ');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/demo-connect');
    const body = init.body;
    expect(body).toBeInstanceOf(FormData);
    if (!(body instanceof FormData)) return;
    expect(body.get('name')).toBe('me');
    expect(body.get('key')).toBe(' key ');
    expect(onConnected).toHaveBeenCalledOnce();
    expect(hook.result.current.open).toBe(false);
    expect(hook.result.current.dialogProps.handle).toBe('');
  });

  it('does not post while a field is blank', async () => {
    const { hook } = setup();
    await submit(hook, 'me', '   ');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the failure message and clears only the secret on a rejected request', async () => {
    fetchMock.mockResolvedValue(new Response('{"code":"X"}', { status: 400 }));
    const { hook, onConnected } = setup();
    await submit(hook, 'me', 'key');
    expect(notifyIfSessionExpired).toHaveBeenCalled();
    expect(hook.result.current.dialogProps.error).toBe('failed');
    expect(hook.result.current.dialogProps.appPassword).toBe('');
    expect(hook.result.current.dialogProps.handle).toBe('me');
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('maps the error code of a rejected request when a mapper is given', async () => {
    fetchMock.mockResolvedValue(new Response('{"code":"BAD_KEY"}', { status: 400 }));
    const { hook } = setup((code) => `rejected:${String(code)}`);
    await submit(hook, 'me', 'key');
    expect(hook.result.current.dialogProps.error).toBe('rejected:BAD_KEY');
  });

  it('passes an undefined code when the rejected body is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 502 }));
    const { hook } = setup((code) => `rejected:${String(code)}`);
    await submit(hook, 'me', 'key');
    expect(hook.result.current.dialogProps.error).toBe('rejected:undefined');
  });

  it('shows the failure message when the request throws', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const { hook } = setup((code) => `rejected:${String(code)}`);
    await submit(hook, 'me', 'key');
    expect(hook.result.current.dialogProps.error).toBe('failed');
    expect(hook.result.current.dialogProps.pending).toBe(false);
  });

  it('opens prefilled with a handle and closes on demand', () => {
    const { hook } = setup();
    act(() => hook.result.current.show('prefilled'));
    expect(hook.result.current.open).toBe(true);
    expect(hook.result.current.dialogProps.handle).toBe('prefilled');
    act(() => hook.result.current.dialogProps.onClose());
    expect(hook.result.current.open).toBe(false);
  });
});

describe('useApiKeyConnect', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.mocked(notifyIfSessionExpired).mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  function setupApiKey(rejectedMessage?: (code: unknown) => string) {
    const onConnected = vi.fn();
    const hook = renderHook(() => useApiKeyConnect({
      endpoint: '/api/devto-connect',
      field: 'apiKey',
      failureMessage: 'failed',
      rejectedMessage,
      onConnected,
    }));
    return { hook, onConnected };
  }

  async function submitApiKey(
    hook: ReturnType<typeof setupApiKey>['hook'],
    apiKey: string,
  ): Promise<void> {
    act(() => hook.result.current.show());
    act(() => hook.result.current.dialogProps.onApiKeyChange(apiKey));
    await act(async () => hook.result.current.dialogProps.onSubmit());
  }

  it('posts the trimmed API key, then closes, clears it and reports success', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    const { hook, onConnected } = setupApiKey();
    await submitApiKey(hook, '  secret-key  ');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/devto-connect');
    expect(init.method).toBe('POST');
    const body = init.body;
    expect(body).toBeInstanceOf(FormData);
    if (!(body instanceof FormData)) return;
    expect(body.get('apiKey')).toBe('secret-key');
    expect(onConnected).toHaveBeenCalledOnce();
    expect(hook.result.current.open).toBe(false);
    expect(hook.result.current.dialogProps.apiKey).toBe('');
    expect(hook.result.current.dialogProps.error).toBeNull();
    expect(hook.result.current.dialogProps.pending).toBe(false);
  });

  it('does not post a blank API key', async () => {
    const { hook, onConnected } = setupApiKey();
    await submitApiKey(hook, '   ');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
    expect(hook.result.current.open).toBe(true);
  });

  it('does not post twice while a request is pending', async () => {
    let resolveFetch: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const { hook, onConnected } = setupApiKey();
    act(() => hook.result.current.show());
    act(() => hook.result.current.dialogProps.onApiKeyChange('secret-key'));
    let firstSubmit: Promise<void> = Promise.resolve();
    act(() => { firstSubmit = Promise.resolve(hook.result.current.dialogProps.onSubmit()); });
    expect(hook.result.current.dialogProps.pending).toBe(true);
    await act(async () => hook.result.current.dialogProps.onSubmit());
    expect(fetchMock).toHaveBeenCalledOnce();
    await act(async () => {
      resolveFetch(new Response('{}', { status: 200 }));
      await firstSubmit;
    });
    expect(onConnected).toHaveBeenCalledOnce();
    expect(hook.result.current.dialogProps.pending).toBe(false);
  });

  it('shows the failure message and clears the key on a rejected request without a mapper', async () => {
    fetchMock.mockResolvedValue(new Response('{"code":"DEVTO_CREDENTIAL_REJECTED"}', { status: 422 }));
    const { hook, onConnected } = setupApiKey();
    await submitApiKey(hook, 'secret-key');
    expect(notifyIfSessionExpired).toHaveBeenCalledOnce();
    expect(hook.result.current.dialogProps.error).toBe('failed');
    expect(hook.result.current.dialogProps.apiKey).toBe('');
    expect(hook.result.current.open).toBe(true);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('maps the rejected error code when a mapper is given', async () => {
    fetchMock.mockResolvedValue(new Response('{"code":"DEVTO_CREDENTIAL_REJECTED"}', { status: 422 }));
    const { hook } = setupApiKey((code) => `rejected:${String(code)}`);
    await submitApiKey(hook, 'secret-key');
    expect(hook.result.current.dialogProps.error).toBe('rejected:DEVTO_CREDENTIAL_REJECTED');
  });

  it('passes an undefined code when the rejected body is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 502 }));
    const { hook } = setupApiKey((code) => `rejected:${String(code)}`);
    await submitApiKey(hook, 'secret-key');
    expect(hook.result.current.dialogProps.error).toBe('rejected:undefined');
  });

  it('shows the failure message and clears the key when the request throws', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const { hook, onConnected } = setupApiKey((code) => `rejected:${String(code)}`);
    await submitApiKey(hook, 'secret-key');
    expect(hook.result.current.dialogProps.error).toBe('failed');
    expect(hook.result.current.dialogProps.apiKey).toBe('');
    expect(hook.result.current.dialogProps.pending).toBe(false);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('clears an existing error when the API key changes', async () => {
    fetchMock.mockResolvedValue(new Response('{"code":"X"}', { status: 400 }));
    const { hook } = setupApiKey();
    await submitApiKey(hook, 'secret-key');
    expect(hook.result.current.dialogProps.error).toBe('failed');
    act(() => hook.result.current.dialogProps.onApiKeyChange('new-key'));
    expect(hook.result.current.dialogProps.apiKey).toBe('new-key');
    expect(hook.result.current.dialogProps.error).toBeNull();
  });

  it('opens and closes on demand without clearing the typed key', () => {
    const { hook } = setupApiKey();
    expect(hook.result.current.open).toBe(false);
    expect(hook.result.current.dialogProps).toMatchObject({ apiKey: '', error: null, pending: false });
    act(() => hook.result.current.show());
    act(() => hook.result.current.dialogProps.onApiKeyChange('secret-key'));
    act(() => hook.result.current.dialogProps.onClose());
    expect(hook.result.current.open).toBe(false);
    expect(hook.result.current.dialogProps.apiKey).toBe('secret-key');
    act(() => hook.result.current.show());
    expect(hook.result.current.open).toBe(true);
  });
});
