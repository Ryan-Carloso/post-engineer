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
      const chain = {
        eq: vi.fn((column: string, value: unknown) => {
          accountFilters.push({ column, value });
          return chain;
        }),
        in: vi.fn(async (inColumn: string, values: unknown) => {
          accountFilters.push({ column: inColumn, value: values });
          return input.accountError === undefined
            ? { data: input.accounts ?? [], error: null }
            : { data: null, error: input.accountError };
        }),
      };
      return {
        select: vi.fn(() => chain),
      };
    }
    if (table === 'video_uploads') {
      return {
        select: vi.fn(() => {
          const chain = {
            eq: vi.fn((column: string, value: unknown) => {
              uploadFilters.push({ column, value });
              return chain;
            }),
            maybeSingle: vi.fn(async () =>
              input.uploadError === undefined
                ? { data: input.upload ?? null, error: null }
                : { data: null, error: input.uploadError },
            ),
          };
          return chain;
        }),
      };
    }
    return {};
  });
  return { client: { from } as unknown as SupabaseClient, accountFilters, uploadFilters };
}

const IMAGE = { kind: 'image' as const, contentType: 'image/jpeg', sizeBytes: 1024 };

describe('assertWordpressAccountConstraints', () => {
  it('does nothing for another provider or an empty account list, and fails closed when media facts are missing', async () => {
    const { client } = mockClient({ accounts: [] });
    await assertWordpressAccountConstraints(client, 'user-1', 'youtube', ['acc-1'], IMAGE);
    await assertWordpressAccountConstraints(client, 'user-1', 'youtube', ['acc-1'], null);
    await assertWordpressAccountConstraints(client, 'user-1', 'wordpress', [], IMAGE);
    await assertWordpressAccountConstraints(client, '', 'wordpress', ['  '], IMAGE);
    await assertWordpressAccountConstraints(client, 'user-1', 'wordpress', [], null);
    await expect(
      assertWordpressAccountConstraints(client, 'user-1', 'wordpress', ['acc-1'], null),
    ).rejects.toThrow('media: WordPress account limits require a known media type');
    await expect(
      assertWordpressAccountConstraints(client, 'user-1', 'wordpress', ['acc-1'], null),
    ).rejects.toBeInstanceOf(PublishPlanError);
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
    await assertWordpressAccountConstraints(client, 'user-1', 'wordpress', ['https://example.com:1', 'https://example.com:1'], IMAGE);
    expect(accountFilters).toEqual([
      { column: 'user_id', value: 'user-1' },
      { column: 'provider', value: 'wordpress' },
      { column: 'provider_account_id', value: ['https://example.com:1'] },
    ]);
  });

  it('fails closed when the owner user id is missing', async () => {
    const { client, accountFilters } = mockClient({ accounts: [] });
    await expect(assertWordpressAccountConstraints(client, '  ', 'wordpress', ['site:1'], IMAGE)).rejects.toBeInstanceOf(
      PublishPlanError,
    );
    expect(accountFilters).toEqual([]);
  });

  it('rejects missing, zero and non-finite media sizes', async () => {
    for (const sizeBytes of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { client } = mockClient({
        accounts: [{ provider_account_id: 'site:1', account_metadata: null }],
      });
      await expect(
        assertWordpressAccountConstraints(client, 'user-1', 'wordpress', ['site:1'], { ...IMAGE, sizeBytes }),
      ).rejects.toThrow(/WordPress media size could not be determined/);
    }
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
    await expect(assertWordpressAccountConstraints(tooBig.client, 'user-1', 'wordpress', ['site:1'], IMAGE)).rejects.toBeInstanceOf(
      PublishPlanError,
    );
    await expect(assertWordpressAccountConstraints(tooBig.client, 'user-1', 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
      /image exceeds the WordPress upload limit/,
    );

    const kindRestricted = mockClient({
      accounts: [{ provider_account_id: 'site:1', account_metadata: { allowedMediaKinds: ['video'] } }],
    });
    await expect(assertWordpressAccountConstraints(kindRestricted.client, 'user-1', 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
      /only accepts video/,
    );

    const topLevelSnake = mockClient({
      accounts: [{ provider_account_id: 'site:1', account_metadata: { max_upload_bytes: 100 } }],
    });
    await expect(assertWordpressAccountConstraints(topLevelSnake.client, 'user-1', 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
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
      assertWordpressAccountConstraints(huge.client, 'user-1', 'wordpress', ['site:1'], {
        kind: 'video',
        contentType: 'video/mp4',
        sizeBytes: MAX_VIDEO_UPLOAD_BYTES + 1,
      }),
    ).rejects.toThrow(/200 MB/);
  });

  it('skips malformed rows and fails closed when no row matches a selected account', async () => {
    const malformed = mockClient({
      accounts: [
        { provider_account_id: 7 as unknown as string, account_metadata: { maxUploadBytes: 1 } },
        { provider_account_id: 'site:1', account_metadata: null },
      ],
    });
    await expect(assertWordpressAccountConstraints(malformed.client, 'user-1', 'wordpress', ['site:1'], IMAGE)).resolves.toBeUndefined();

    const missing = mockClient({ accounts: [] });
    await expect(assertWordpressAccountConstraints(missing.client, 'user-1', 'wordpress', ['site:other'], IMAGE)).rejects.toThrow(
      'media: WordPress account limits could not be resolved for every account',
    );
    const partial = mockClient({ accounts: [{ provider_account_id: 'site:1', account_metadata: null }] });
    await expect(
      assertWordpressAccountConstraints(partial.client, 'user-1', 'wordpress', ['site:1', 'site:2'], IMAGE),
    ).rejects.toThrow('media: WordPress account limits could not be resolved for every account');
  });

  it('throws when account limits cannot be loaded', async () => {
    const { client } = mockClient({ accountError: new Error('db offline') });
    await expect(assertWordpressAccountConstraints(client, 'user-1', 'wordpress', ['site:1'], IMAGE)).rejects.toThrow(
      'Failed to load WordPress account limits: db offline',
    );
  });

  it('routes only social providers through the constraint check', async () => {
    const { client } = mockClient({ accounts: [{ provider_account_id: 'site:1', account_metadata: null }] });
    await assertMediaConstraintsForProviders(client, 'user-1', 'myspace', ['site:1'], IMAGE);
    expect(client.from).not.toHaveBeenCalled();

    await assertMediaConstraintsForProviders(client, 'user-1', 'wordpress', ['site:1'], IMAGE);
    expect(client.from).toHaveBeenCalledWith('social_accounts');
  });
});

describe('loadUploadMediaConstraintFacts', () => {
  it('prefers the detected content type and falls back to the declared one', async () => {
    const detected = mockClient({
      upload: { detected_content_type: 'image/png', declared_content_type: 'image/jpeg', size_bytes: 2048 },
    });
    await expect(loadUploadMediaConstraintFacts(detected.client, 'user-1', '00000000-0000-4000-8000-0000000000a1')).resolves.toEqual({
      kind: 'image',
      contentType: 'image/png',
      sizeBytes: 2048,
    });
    expect(detected.uploadFilters).toEqual([
      { column: 'id', value: '00000000-0000-4000-8000-0000000000a1' },
      { column: 'user_id', value: 'user-1' },
    ]);

    const declared = mockClient({
      upload: { detected_content_type: null, declared_content_type: 'video/quicktime', size_bytes: 4096 },
    });
    await expect(loadUploadMediaConstraintFacts(declared.client, 'user-1', '00000000-0000-4000-8000-0000000000a2')).resolves.toEqual({
      kind: 'video',
      contentType: 'video/quicktime',
      sizeBytes: 4096,
    });
  });

  it('returns null without querying when the media ref is a legacy storage path', async () => {
    const legacy = mockClient({
      upload: { detected_content_type: 'video/mp4', declared_content_type: null, size_bytes: 2048 },
    });
    await expect(loadUploadMediaConstraintFacts(legacy.client, 'user-1', 'review-demo/1.mp4')).resolves.toBeNull();
    expect(legacy.uploadFilters).toEqual([]);
  });

  it('returns null for a missing row and for missing or unsupported content types', async () => {
    await expect(loadUploadMediaConstraintFacts(mockClient({ upload: null }).client, 'user-1', '00000000-0000-4000-8000-0000000000a1')).resolves.toBeNull();
    for (const upload of [
      { detected_content_type: null, declared_content_type: null, size_bytes: 1 },
      { detected_content_type: '', declared_content_type: '', size_bytes: 1 },
      { detected_content_type: 'application/pdf', declared_content_type: null, size_bytes: 1 },
    ]) {
      await expect(loadUploadMediaConstraintFacts(mockClient({ upload }).client, 'user-1', '00000000-0000-4000-8000-0000000000a2')).resolves.toBeNull();
    }
  });

  it('uses zero when the stored size is missing and throws on a query error', async () => {
    const noSize = mockClient({ upload: { detected_content_type: 'image/jpeg', size_bytes: null } });
    await expect(loadUploadMediaConstraintFacts(noSize.client, 'user-1', '00000000-0000-4000-8000-0000000000a1')).resolves.toEqual({
      kind: 'image',
      contentType: 'image/jpeg',
      sizeBytes: 0,
    });

    const failed = mockClient({ uploadError: new Error('query failed') });
    await expect(loadUploadMediaConstraintFacts(failed.client, 'user-1', '00000000-0000-4000-8000-0000000000a1')).rejects.toThrow(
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
    expect(
      mediaConstraintFactsFromUpload({ detected_content_type: 'application/pdf', declared_content_type: null, size_bytes: 5 }),
    ).toBeNull();
  });
});
