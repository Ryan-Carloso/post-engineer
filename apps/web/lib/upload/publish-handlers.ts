import 'server-only';

import type { SocialProvider } from '@/lib/contracts/providers';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';
import { handleBlueskyUpload } from '@/lib/upload/bluesky-handler';
import { handleInstagramUpload, handleYoutubeUpload } from '@/lib/upload/handlers';
import { handleFacebookUpload } from '@/lib/upload/facebook-handler';
import { handleFanvueUpload } from '@/lib/upload/fanvue-handler';
import { handleLinkedinUpload } from '@/lib/upload/linkedin-handler';
import { handlePinterestUpload } from '@/lib/upload/pinterest-handler';
import { handleRumbleUpload } from '@/lib/upload/rumble-handler';
import { handleTelegramUpload } from '@/lib/upload/telegram-handler';
import { handleThreadsUpload } from '@/lib/upload/threads-handler';
import { handleThreespeakUpload } from '@/lib/upload/threespeak-handler';
import type { PublishCall } from '@/lib/upload/remote-work';
import type { PendingUpload, UploadHop } from '@/lib/upload/resumable/hop';

export interface PublishHandlerResponse {
  success: boolean;
  successCount?: number;
  results?: ContentUploadAccountResult[];
  pending?: PendingUpload[];
}

export interface PublishWaits {
  call?: PublishCall;
  hop?: UploadHop;
  signal?: AbortSignal;
}

export type PublishHandler = (
  formData: FormData,
  ownerUserId: string,
  logId: string,
  startTime: number,
  waits?: PublishWaits,
) => Promise<PublishHandlerResponse>;

export const PUBLISH_HANDLERS: Record<SocialProvider, PublishHandler> = {
  youtube: (formData, ownerUserId, logId, startTime, waits) =>
    waits?.hop === undefined
      ? handleYoutubeUpload(formData, ownerUserId, logId, startTime)
      : handleYoutubeUpload(formData, ownerUserId, logId, startTime, waits.hop),
  instagram: (formData, ownerUserId, logId, startTime, waits) =>
    waits?.call === undefined
      ? handleInstagramUpload(formData, ownerUserId, logId, startTime)
      : handleInstagramUpload(formData, ownerUserId, logId, startTime, waits.call),
  bluesky: (formData, ownerUserId, _logId, _startTime, waits) =>
    handleBlueskyUpload(formData, ownerUserId, waits?.call ?? waits?.signal),
  linkedin: (formData, ownerUserId, _logId, _startTime, waits) =>
    handleLinkedinUpload(formData, ownerUserId, waits?.signal),
  threads: (formData, ownerUserId, _logId, _startTime, waits) => handleThreadsUpload(formData, ownerUserId, waits?.call),
  facebook: (formData, ownerUserId, _logId, _startTime, waits) =>
    handleFacebookUpload(formData, ownerUserId, waits?.signal),
  pinterest: (formData, ownerUserId, _logId, _startTime, waits) =>
    handlePinterestUpload(formData, ownerUserId, waits?.call ?? waits?.signal),
  '3speak': (formData, ownerUserId, _logId, _startTime, waits) =>
    handleThreespeakUpload(formData, ownerUserId, waits?.hop ?? waits?.signal),
  rumble: (formData, ownerUserId, _logId, _startTime, waits) =>
    handleRumbleUpload(formData, ownerUserId, waits?.signal),
  fanvue: (formData, ownerUserId, _logId, _startTime, waits) =>
    handleFanvueUpload(formData, ownerUserId, waits?.call ?? waits?.signal),
  telegram: (formData, ownerUserId, _logId, _startTime, waits) =>
    handleTelegramUpload(formData, ownerUserId, waits?.signal),
};
