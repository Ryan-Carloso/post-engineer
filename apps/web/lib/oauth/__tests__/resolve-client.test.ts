import { describe, it, expect, vi } from 'vitest';
import { clientStillExists, resolveClient } from '../resolve-client';
import { fetchCimdDocument } from '../clients';

vi.mock('../clients', async (importOriginal) => {
  const original = await importOriginal<typeof import('../clients')>();
  return { ...original, fetchCimdDocument: vi.fn() };
});

function serviceClientWith(row: unknown) {
  const single = vi.fn().mockResolvedValue({ data: row, error: null });
  const eq = vi.fn().mockReturnValue({ single });
  const select = vi.fn().mockReturnValue({ eq });
  return { from: vi.fn().mockReturnValue({ select }) };
}

describe('resolveClient', () => {
  it('resolves a registered DCR client from the database', async () => {
    const supabase = serviceClientWith({
      client_id: 'mcp_client_abc',
      client_name: 'ChatGPT',
      redirect_uris: ['https://chatgpt.com/connector/callback'],
    });
    const client = await resolveClient(
      'mcp_client_abc',
      supabase as unknown as Parameters<typeof resolveClient>[1],
    );
    expect(client).toEqual({
      clientName: 'ChatGPT',
      redirectUris: ['https://chatgpt.com/connector/callback'],
    });
  });

  it('returns null for unknown client ids', async () => {
    const supabase = serviceClientWith(null);
    const client = await resolveClient(
      'mcp_client_missing',
      supabase as unknown as Parameters<typeof resolveClient>[1],
    );
    expect(client).toBeNull();
  });

  it('resolves CIMD urls without touching the database', async () => {
    vi.mocked(fetchCimdDocument).mockResolvedValue({
      redirect_uris: ['https://chatgpt.com/connector/callback'],
    });
    const from = vi.fn();
    const client = await resolveClient(
      'https://chatgpt.com/mcp-client.json',
      { from } as unknown as Parameters<typeof resolveClient>[1],
    );
    expect(client).toEqual({
      clientName: 'MCP client',
      redirectUris: ['https://chatgpt.com/connector/callback'],
    });
    expect(from).not.toHaveBeenCalled();
  });
});

describe('clientStillExists', () => {
  type Service = Parameters<typeof clientStillExists>[1];
  const answering = (result: unknown): Service =>
    ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => result }) }) }) }) as unknown as Service;

  it.each([
    [{ client_id: 'mcp_client_abc' }, true],
    [null, false],
  ])('answers from the row %o', async (data, expected) => {
    await expect(clientStillExists('mcp_client_abc', answering({ data, error: null }))).resolves.toBe(expected);
  });

  it('throws instead of calling the client removed when the lookup fails', async () => {
    const error = { message: 'down' };
    await expect(clientStillExists('mcp_client_abc', answering({ data: null, error }))).rejects.toBe(error);
  });

  it('accepts a client identified by a URL without a lookup', async () => {
    await expect(clientStillExists('https://chatgpt.com/mcp-client.json', {} as Service)).resolves.toBe(true);
  });
});
