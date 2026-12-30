import type { SupabaseClient } from '@supabase/supabase-js';

import type { AccountNeedsReconnectWarning } from '@/lib/account-needs-reconnect';
import type { NearDuplicateCopyWarning } from '@/lib/contracts/schedule-warnings';
import type { VideoUploadRow } from '@/lib/videos/signed-upload';
import type { Provider } from './providers-validation';
import type { ExistingMediaFormFields } from './publish-form';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import type { ImageContentType, PublishExistingRequest } from './schema';

export interface PublishExistingContext {
  aiLabel: boolean;
  route: string;
  supabase: SupabaseClient;
  userId: string;
  request: Request;
  input: PublishExistingRequest;
  accountIds: Record<Provider, string[]>;
  reconnectWarning: AccountNeedsReconnectWarning | null;
  copyWarning: NearDuplicateCopyWarning | null;
  uploadRow: VideoUploadRow | null;
  uploadRows: VideoUploadRow[];
  image: { buffer: Buffer; contentType: ImageContentType } | null;
  thumbnailRow: VideoUploadRow | null;
  thumbnail: YoutubeThumbnail | null;
  publishKey: string;
  logId: string;
  startTime: number;
}

export function fieldsFor(
  input: Omit<PublishExistingRequest, 'personaId'>,
  provider: Provider,
  accountIds: string[],
  aiLabel = false,
  publishKey?: string,
): ExistingMediaFormFields {
  const caption = input.caption?.trim() ? input.caption.trim() : input.description;
  return {
    title: input.title,
    description: input.description,
    caption,
    ...(publishKey === undefined ? {} : { publishKey }),
    tags: input.tags ?? [],
    privacyStatus: input.privacyStatus ?? 'public',
    boardId: input.publishing.pinterestBoardId ?? '',
    aiLabel,
    accountIds,
    firstComment: input.firstComment,
  };
}
