import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import {
  assertMediaConstraintsForProviders,
  assertWordpressAccountConstraints,
  loadUploadMediaConstraintFacts,
  mediaConstraintFactsFromUpload,
} from '@/lib/publisher/account-constraints';
import { PublishPlanError } from '@/lib/publisher/plan';

interface MockAccountRow {
  provider_account_id: string;
  account_metadata: Record<string, unknown> | null;
}

function mockClient(input: {
  accounts?: MockAccountRow[];
  accountError?: unknown;
  upload?: Record<string, unknown> | null;
  uploadError?: unknown;
}): { client: SupabaseClient; accountFilters: Array<{ column: string; value: unknown }>; uploadFilters: Array<{ column: string; value: unknown }> } {
  const accountFilters: Array<{ column: string; value: unknown }> = [];
  const uploadFilters: Array<{ column: string; value: unknown }> = [];
  const from = vi.fn((table: string) => {
    if (table === 'social_accounts') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn((column: string, value: unknown) => {
            accountFilters.push({ column, value });
            return {
              in: vi.fn(async (inColumn: string, values: unknown) => {
                accountFilters.push({ column: inColumn, value: values });
                return input.accountError === undefined
                  ? { data: input.accounts ?? [], error: null }
                  : { data: null, error: input.accountError };
              }),
            };
          }),
        })),
      };
    }
    if (table === 'video_uploads') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn((column: string, value: unknown) => {
            uploadFilters.push({ column, value });
            return {
              maybeSingle: vi.fn(async () =>
                input.uploadError === undefined
                  ? { data: input.upload ?? null, error: null }
                  : { data: null, error: input.uploadError },
              ),
            };
          }),
        })),
      };
    }
    return {};
  });
  return { client: { from } as unknown as SupabaseClient, accountFilters, uploadFilters };
}

const IMAGE = { kind: 'image' as const, contentType: 'image/jpeg', sizeBytes: 1024 };

describe('assertWordpressAccountConstraints', () => {
  it('does nothing for another provider, null media or an empty account list', async () => {
    const { client } = mockClient({ accounts: [] });
    await assertWordpressAccountConstraints(client, 'youtube', ['acc-1'], IMAGE);
    await assertWordpressAccountConstraints(client, 'wordpress', ['acc-1'], null);
    await assertWordpressAccountConstraints(client, 'wordpress', [], IMAGE);
    await assertWordpressAccountConstraints(client, 'wordpress', ['  '], IMAGE);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('queries WordPress account metadata for the selected account ids and allows valid media', async () => {
    const { client, accountFilters } = mockClient({
      accounts: [
        {
          provider_account_id: 'https://example.com:1',
          account_metadata: { siteUrl: 'https://example.com', limits: { maxUploadBytes: 2 * 1024 * 1024 } },
        },
      ],
    });
    await assertWordpressAccountConstraints(client, 'wordpress', ['https://example.com:1', 'https://example.com:1'], IMAGE);
    expect(accountFilters).toEqual([
      { column: 'provider', value: 'wordpress' },
      { column: 'provider_account_id', value: ['https://example.com:1'] },
    ]);
  });

  it('rejects media above the instance limit or of a disallowed kind with PublishPlanError', async () => {
    const tooBig = mockClient({
      accounts: [
        {
          provider_account_id: 'site:1',
          account_metadata: { limits: { max_upload_bytes: 100 } },
        },
      ],
    });
    await expect(assertWordpressAccountConstraints(tooBig.client, 'wordpress', ['site:1'], IMAGE)).rejects.toBeInstanceOf(
      PublishPlanError,
    );
    await expect(assertWordpressAccountConstraints(tooBig.client, 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
      /image exceeds the WordPress upload limit/,
    );

    const kindRestricted = mockClient({
      accounts: [{ provider_account_id: 'site:1', account_metadata: { allowedMediaKinds: ['video'] } }],
    });
    await expect(assertWordpressAccountConstraints(kindRestricted.client, 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
      /only accepts video/,
    );

    const topLevelSnake = mockClient({
      accounts: [{ provider_account_id: 'site:1', account_metadata: { max_upload_bytes: 100 } }],
    });
    await expect(assertWordpressAccountConstraints(topLevelSnake.client, 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
      PublishPlanError,
    );
  });

  it('never lets account metadata raise the product ceiling', async () => {
    const huge = mockClient({
      accounts: [
        {
          provider_account_id: 'site:1',
          account_metadata: { limits: { maxUploadBytes: 1024 * 1024 * 1024 } },
        },
      ],
    });
    await expect(
      assertWordpressAccountConstraints(huge.client, 'wordpress', ['site:1'], {
        kind: 'video',
        contentType: 'video/mp4',
        sizeBytes: MAX_VIDEO_UPLOAD_BYTES + 1,
      }),
    ).rejects.toThrow(/200 MB/);
  });

  it('skips malformed rows and passes when no row matches the selected accounts', async () => {
    const malformed = mockClient({
      accounts: [
        { provider_account_id: 7 as unknown as string, account_metadata: { maxUploadBytes: 1 } },
        { provider_account_id: 'site:1', account_metadata: null },
      ],
    });
    await expect(assertWordpressAccountConstraints(malformed.client, 'wordpress', ['site:1'], IMAGE)).resolves.toBeUndefined();

    const missing = mockClient({ accounts: [] });
    await expect(assertWordpressAccountConstraints(missing.client, 'wordpress', ['site:other'], IMAGE)).resolves.toBeUndefined();
  });

  it('throws when account limits cannot be loaded', async () => {
    const { client } = mockClient({ accountError: new Error('db offline') });
    await expect(assertWordpressAccountConstraints(client, 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
      'Failed to load WordPress account limits: db offline',
    );
  });

  it('routes only social providers through the constraint check', async () => {
    const { client } = mockClient({ accounts: [] });
    await assertMediaConstraintsForProviders(client, 'myspace', ['site:1'], IMAGE);
    expect(client.from).not.toHaveBeenCalled();

    await assertMediaConstraintsForProviders(client, 'wordpress', ['site:1'], IMAGE);
    expect(client.from).toHaveBeenCalledWith('social_accounts');
  });
});

describe('loadUploadMediaConstraintFacts', () => {
  it('prefers the detected content type and falls back to the declared one', async () => {
    const detected = mockClient({
      upload: { detected_content_type: 'image/png', declared_content_type: 'image/jpeg', size_bytes: 2048 },
    });
    await expect(loadUploadMediaConstraintFacts(detected.client, 'upload-1')).resolves.toEqual({
      kind: 'image',
      contentType: 'image/png',
      sizeBytes: 2048,
    });
    expect(detected.uploadFilters).toEqual([{ column: 'id', value: 'upload-1' }]);

    const declared = mockClient({
      upload: { detected_content_type: null, declared_content_type: 'video/quicktime', size_bytes: 4096 },
    });
    await expect(loadUploadMediaConstraintFacts(declared.client, 'upload-2')).resolves.toEqual({
      kind: 'video',
      contentType: 'video/quicktime',
      sizeBytes: 4096,
    });
  });

  it('returns null for missing rows, missing content types or unsupported content types', async () => {
    await expect(loadUploadMediaConstraintFacts(mockClient({ upload: null }).client, 'u1')).resolves.toBeNull();
    await expect(
      loadUploadMediaConstraintFacts(mockClient({ upload: { detected_content_type: null, declared_content_type: null, size_bytes: 1 } }).client, 'u2'),
    ).resolves.toBeNull();
    await expect(
      loadUploadMediaConstraintFacts(mockClient({ upload: { detected_content_type: 'application/pdf', size_bytes: 1 } }).client, 'u3'),
    ).resolves.toBeNull();
  });

  it('uses zero when the stored size is missing and throws on a query error', async () => {
    const noSize = mockClient({ upload: { detected_content_type: 'image/jpeg', size_bytes: null } });
    await expect(loadUploadMediaConstraintFacts(noSize.client, 'u1')).resolves.toEqual({
      kind: 'image',
      contentType: 'image/jpeg',
      sizeBytes: 0,
    });

    const failed = mockClient({ uploadError: new Error('query failed') });
    await expect(loadUploadMediaConstraintFacts(failed.client, 'u1')).rejects.toThrow(
      'Failed to load upload media facts: query failed',
    );
  });

  it('builds facts from upload rows used by direct slot validation', () => {
    expect(
      mediaConstraintFactsFromUpload({
        detected_content_type: 'image/png',
        declared_content_type: 'image/jpeg',
        size_bytes: 5,
      }),
    ).toEqual({ kind: 'image', contentType: 'image/png', sizeBytes: 5 });
    expect(
      mediaConstraintFactsFromUpload({
        detected_content_type: null,
        declared_content_type: 'video/mp4',
        size_bytes: null,
      }),
    ).toEqual({ kind: 'video', contentType: 'video/mp4', sizeBytes: 0 });
    expect(
      mediaConstraintFactsFromUpload({ detected_content_type: null, declared_content_type: null, size_bytes: 5 }),
    ).toBeNull();
  });
});
