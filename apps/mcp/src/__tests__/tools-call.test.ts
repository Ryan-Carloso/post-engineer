import { describe, expect, it } from 'vitest';

import { handleLibraryCall } from '../tools-call.js';

describe('handleLibraryCall', () => {
  it('returns the error text and the error flag when the client call fails', async () => {
    const response = await handleLibraryCall(async () => {
      throw new Error('boom');
    }, 'reading accounts');
    expect(response.isError).toBe(true);
    expect(response.content[0]).toEqual({ type: 'text', text: 'Error reading accounts: boom' });
  });

  it('accepts a fixed success prefix and a prefix function', async () => {
    const fixed = await handleLibraryCall(async () => ({ ok: true }), 'reading', 'Loaded');
    expect(fixed.content[0]).toEqual({ type: 'text', text: 'Loaded: {\n  "ok": true\n}' });
    const computed = await handleLibraryCall(async () => ({ ok: true }), 'reading', () => 'Loaded');
    expect(computed.content[0]).toEqual({ type: 'text', text: 'Loaded: {\n  "ok": true\n}' });
  });

  it('keeps the read successful when the image extractor throws', async () => {
    const response = await handleLibraryCall(
      async () => ({ ok: true }),
      'reading',
      undefined,
      () => {
        throw new Error('image extraction failed');
      },
    );
    expect(response.isError).toBeUndefined();
    expect(response.content).toEqual([{ type: 'text', text: '{\n  "ok": true\n}' }]);
  });
});
