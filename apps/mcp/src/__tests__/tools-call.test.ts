import { describe, expect, it } from 'vitest';

import { handleLibraryCall } from '../tools-call.js';

describe('handleLibraryCall', () => {
  it('returns the error text and the error flag when the client call fails', async () => {
    const response = await handleLibraryCall('accounts', 'list', async () => {
      throw new Error('boom');
    });
    expect(response.isError).toBe(true);
    expect(response.content[0]).toEqual({ type: 'text', text: 'Error in accounts · list: boom' });
  });

  it('accepts a fixed success prefix and a prefix function', async () => {
    const fixed = await handleLibraryCall('accounts', 'list', async () => ({ ok: true }), 'Loaded');
    expect(fixed.content[0]).toEqual({ type: 'text', text: 'Loaded: {"ok":true}' });
    const computed = await handleLibraryCall('accounts', 'list', async () => ({ ok: true }), () => 'Loaded');
    expect(computed.content[0]).toEqual({ type: 'text', text: 'Loaded: {"ok":true}' });
  });

  it('keeps the read successful when the image extractor throws', async () => {
    const response = await handleLibraryCall(
      'accounts',
      'list',
      async () => ({ ok: true }),
      undefined,
      () => {
        throw new Error('image extraction failed');
      },
    );
    expect(response.isError).toBeUndefined();
    expect(response.content).toEqual([{ type: 'text', text: '{"ok":true}' }]);
  });
});
