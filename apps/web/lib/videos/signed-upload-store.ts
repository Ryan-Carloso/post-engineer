import 'server-only';

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { syncMediaExpiry } from '@/lib/dispatch/media-expiry';
import { listLiveUploadSlotTimes } from '@/lib/videos/scheduled-upload-slots';
import type { VideoUploadRow, VideoUploadStore } from '@/lib/videos/signed-upload';

interface QueryError {
  message: string;
}

interface ExpiredUploadQuery {
  order: (column: string, options: { ascending: boolean }) => {
    limit: (count: number) => Promise<{
      data: Array<Pick<VideoUploadRow, 'id' | 'storage_path'>> | null;
      error: QueryError | null;
    }>;
  };
}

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
          eq: (column: string, value: string) => {
            select: (columns: string) => Promise<{ data: unknown[] | null; error: QueryError | null }>;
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
    async updateUpload(id, expectedStatus, patch) {
      const { data, error } = await table()
        .update({ ...patch })
        .eq('id', id)
        .eq('status', expectedStatus)
        .select('id');
      if (error !== null) throw new Error(`Failed to update the video upload: ${error.message}`);
      const updated = data !== null && data.length > 0;
      if (updated && typeof patch.expires_at === 'string') await syncMediaExpiry('video_upload', id, patch.expires_at);
      return updated;
    },
    async deleteUpload(id) {
      const { error } = await table().delete().eq('id', id);
      if (error !== null) throw new Error(`Failed to remove the video upload: ${error.message}`);
    },
    async listLiveSlotTimes(uploadIds) {
      return listLiveUploadSlotTimes(supabase, uploadIds);
    },
    async listExpired(now, limit, onlyId) {
      const expired = table()
        .select('id, storage_path')
        .lte('expires_at', now.toISOString())
        .in('status', ['pending', 'ready']);
      const { data, error } = await (onlyId === undefined ? expired : expired.eq('id', onlyId))
        .order('expires_at', { ascending: true })
        .limit(limit);
      if (error !== null) throw new Error(`Failed to list expired video uploads: ${error.message}`);
      return data ?? [];
    },
  };
}
