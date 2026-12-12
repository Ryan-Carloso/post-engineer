import type { OAuth2Client } from 'google-auth-library';
import { uploadYouTubeVideoStep, type YouTubeVideoMetadata } from '@/lib/youtube';
import { hopState, type UploadHop } from './hop';
import type { ResumableStep } from './types';
import type { YouTubeUploadResult, YouTubeUploadState } from './youtube';

export function youtubeAccountUpload(
  authClient: OAuth2Client,
  video: File | Buffer,
  metadata: YouTubeVideoMetadata,
  accountId: string,
  hop: UploadHop | undefined,
): Promise<ResumableStep<YouTubeUploadState, YouTubeUploadResult>> {
  return uploadYouTubeVideoStep(authClient, video, metadata, {
    state: hopState(hop, accountId, 'youtube'),
    deadline: hop?.deadline,
  });
}
