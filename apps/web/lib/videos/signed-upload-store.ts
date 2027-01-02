import 'server-only';

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { syncMediaExpiry } from '@/lib/dispatch/media-expiry';
import { listLiveUploadIds } from '@/lib/videos/scheduled-upload-slots';
import { isUploadReferencedByPost } from '@/lib/videos/slot-upload-references';
import type { VideoUploadRow, VideoUploadStore } from '@/lib/videos/signed-upload';

interface QueryError {
  message: string;
}

interface ExpiredUploadQuery {
  order: (column: string, options: { ascending: boolean }) => {
    limit: (count: number) => Promise<{
      data: Array<Pick<VideoUploadRow, 'id' | 'storage_path' | 'status' | 'expires_at'>> | null;
      error: QueryError | null;
    }>;
  };
}

interface UpdatedUploadQuery {
  select: (columns: string) => Promise<{ data: unknown[] | null; error: QueryError | null }>;
}

const EXPIRABLE_STATUSES = ['pending', 'ready'] as const;
const REMOVAL_RETRY_MS = 10 * 60 * 1000;

export const CLAIMED_UPLOAD_EXPIRY = '1970-01-01T00:00:00.000Z';

export function createSupabaseVideoUploadStore(): VideoUploadStore {
  const supabase = createSupabaseServiceClient();
  const table = () =>
    supabase.from('video_uploads' as never) as unknown as {
      insert: (values: Record<string, unknown>) => Promise<{ error: QueryError | null }>;
      select: (columns: string) => {
        eq: (column: string, value: string) => {
          maybeSingle: () => Promise<{ data: VideoUploadRow | null; error: QueryError | null }>;
        };
        lte: (column: string, value: string) => {
          in: (column: string, values: readonly string[]) => ExpiredUploadQuery & {
            eq: (column: string, value: string) => ExpiredUploadQuery;
          };
        };
      };
      update: (values: Record<string, unknown>) => {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => UpdatedUploadQuery & {
            eq: (column: string, value: string) => UpdatedUploadQuery;
          };
          lte: (column: string, value: string) => {
            in: (column: string, values: readonly string[]) => UpdatedUploadQuery;
          };
        };
      };
      delete: () => { eq: (column: string, value: string) => Promise<{ error: QueryError | null }> };
    };
  return {
    async insertUpload(row) {
      const { error } = await table().insert({ ...row });
      if (error !== null) throw new Error(`Failed to record the video upload: ${error.message}`);
      await syncMediaExpiry('video_upload', row.id, row.expires_at);
      return row;
    },
    async getUpload(id) {
      const { data, error } = await table().select('*').eq('id', id).maybeSingle();
      if (error !== null) throw new Error(`Failed to load the video upload: ${error.message}`);
      return data;
    },
    async updateUpload(id, expectedStatus, patch, expectedExpiresAt) {
      const matching = table()
        .update({ ...patch })
        .eq('id', id)
        .eq('status', expectedStatus);
      const { data, error } = await (
        expectedExpiresAt === undefined ? matching : matching.eq('expires_at', expectedExpiresAt)
      ).select('id');
      if (error !== null) throw new Error(`Failed to update the video upload: ${error.message}`);
      const updated = data !== null && data.length > 0;
      if (updated && typeof patch.expires_at === 'string') await syncMediaExpiry('video_upload', id, patch.expires_at);
      return updated;
    },
    async claimExpiredUpload(id, now) {
      const { data, error } = await table()
        .update({ status: 'pending', expires_at: CLAIMED_UPLOAD_EXPIRY })
        .eq('id', id)
        .lte('expires_at', now.toISOString())
        .in('status', EXPIRABLE_STATUSES)
        .select('id');
      if (error !== null) throw new Error(`Failed to claim the expired video upload: ${error.message}`);
      const claimed = data !== null && data.length > 0;
      if (claimed) {
        await syncMediaExpiry('video_upload', id, new Date(now.getTime() + REMOVAL_RETRY_MS).toISOString());
      }
      return claimed;
    },
    async deleteUpload(id) {
      const { error } = await table().delete().eq('id', id);
      if (error !== null) throw new Error(`Failed to remove the video upload: ${error.message}`);
    },
    async listLiveUploadIds(uploadIds) {
      return listLiveUploadIds(supabase, uploadIds);
    },
    async isReferencedByPost(uploadId) {
      return isUploadReferencedByPost(supabase, uploadId);
    },
    async listExpired(now, limit, onlyId) {
      const expired = table()
        .select('id, storage_path, status, expires_at')
        .lte('expires_at', now.toISOString())
        .in('status', EXPIRABLE_STATUSES);
      const { data, error } = await (onlyId === undefined ? expired : expired.eq('id', onlyId))
        .order('expires_at', { ascending: true })
        .limit(limit);
      if (error !== null) throw new Error(`Failed to list expired video uploads: ${error.message}`);
      return data ?? [];
    },
  };
}
