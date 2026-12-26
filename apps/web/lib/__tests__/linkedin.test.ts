import { createLinkedInResumableUpload } from '@/lib/upload/resumable/linkedin';
import { uploadToCompletion } from '@/lib/upload/resumable/driver';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import {
  exchangeLinkedInCodeForToken,
  fetchLinkedInAdminOrganizations,
  initializeLinkedInVideoUpload,
  finalizeLinkedInVideoUpload,
  createLinkedInMemberPost,
} from '@/lib/linkedin';

const ENV = {
  LINKEDIN_CLIENT_ID: 'client-1',
  LINKEDIN_CLIENT_SECRET: 'secret-1',
  LINKEDIN_REDIRECT_URI: 'https://post-engineer.com/api/linkedin-auth/callback',
};

describe('linkedin — timeouts de saída', () => {
  beforeEach(() => {
    process.env.LINKEDIN_CLIENT_ID = ENV.LINKEDIN_CLIENT_ID;
    process.env.LINKEDIN_CLIENT_SECRET = ENV.LINKEDIN_CLIENT_SECRET;
    process.env.LINKEDIN_REDIRECT_URI = ENV.LINKEDIN_REDIRECT_URI;
    mockFetch.mockReset();
  });

  function signalOf(callIndex: number): AbortSignal {
    const init = mockFetch.mock.calls[callIndex][1] as RequestInit;
    return init.signal as AbortSignal;
  }

  it('carries an AbortSignal on every request: token, orgs, video init, part upload, finalize, post', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ access_token: 'at-1', expires_in: 1 }), { status: 200 }));

    await exchangeLinkedInCodeForToken('code-1').catch(() => undefined);
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ elements: [] }), { status: 200 }));
    await fetchLinkedInAdminOrganizations('at-1');
    mockFetch.mockResolvedValue(new Response(JSON.stringify({
      value: { video: 'urn:li:video:V1', uploadInstructions: [{ uploadUrl: 'https://upload.example/1', firstByte: 0, lastByte: 1, partNumber: 1 }], uploadToken: 'ut' },
    }), { status: 200 }));
    await initializeLinkedInVideoUpload('at-1', 'urn:li:person:1', 2, 'video/mp4');
    mockFetch.mockResolvedValue(new Response('', { status: 200 }));
    await finalizeLinkedInVideoUpload('at-1', 'urn:li:video:V1', 'ut', ['etag-1']);
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: 'urn:li:share:1' }), { status: 201 }));
    await createLinkedInMemberPost('at-1', 'member-1', 'urn:li:video:V1', 'texto');

    expect(mockFetch.mock.calls).toHaveLength(5);
    for (let index = 0; index < mockFetch.mock.calls.length; index += 1) {
      expect(signalOf(index)).toBeInstanceOf(AbortSignal);
    }
  });

  it('gives part uploads a longer budget than JSON calls', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    mockFetch
      .mockResolvedValueOnce(new Response(JSON.stringify({
        value: { video: 'urn:li:video:V1', uploadToken: 'ut', uploadInstructions: [{ uploadUrl: 'https://upload.example/1', firstByte: 0, lastByte: 0, partNumber: 1 }] },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 200, headers: { etag: 'e1' } }))
      .mockResolvedValueOnce(new Response('', { status: 200 }));

    await uploadToCompletion(
      createLinkedInResumableUpload({ accessToken: 'at-1', ownerUrn: 'urn:li:person:1', contentType: 'video/mp4' }),
      new Blob([new Uint8Array([1])]),
    );

    expect(timeoutSpy).toHaveBeenCalledWith(120_000);
    timeoutSpy.mockRestore();

    const jsonTimeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ elements: [] }), { status: 200 }));
    await fetchLinkedInAdminOrganizations('at-1');

    expect(jsonTimeoutSpy).toHaveBeenCalledWith(15_000);
    jsonTimeoutSpy.mockRestore();
  });
});
