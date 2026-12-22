import type { ScheduleMode } from '@/lib/contracts/schedule';
import { FANVUE_SCHEDULE_MIN_LEAD_MS } from '@/lib/native/fanvue';
import {
  fanvueNativeWindow,
  facebookNativeWindow,
  isNativeNetwork,
  youtubeNativeWindow,
  type FacebookNativeKind,
  type NativeWindow,
} from '@/lib/native/types';

const VIDEO_KINDS: readonly string[] = ['upload', 'video'];
const PHOTO_KINDS: readonly string[] = ['image', 'photo'];

export interface PlanNativeInput {
  provider: string;
  mediaKind: string | null;
  slotAt: Date;
  now: Date;
  privacy?: string | null;
  scheduleMode?: ScheduleMode | null;
}

function isVideoKind(mediaKind: string | null): boolean {
  return mediaKind !== null && VIDEO_KINDS.includes(mediaKind);
}

export function facebookKindOf(mediaKind: string | null): FacebookNativeKind {
  if (mediaKind !== null && PHOTO_KINDS.includes(mediaKind)) return 'photo';
  return isVideoKind(mediaKind) ? 'video' : 'feed';
}

export function nativeTargetKind(mediaKind: string | null): 'video' | 'feed' {
  return facebookKindOf(mediaKind) === 'feed' ? 'feed' : 'video';
}

function tooLate(slotAt: Date, now: Date): boolean {
  return slotAt.getTime() - now.getTime() < FANVUE_SCHEDULE_MIN_LEAD_MS;
}

export function planNative(input: PlanNativeInput): NativeWindow {
  if (input.scheduleMode === 'site') return 'alarm';
  if (!isNativeNetwork(input.provider)) return 'alarm';
  if (tooLate(input.slotAt, input.now)) return 'alarm';
  const publishAt = input.slotAt.toISOString();
  if (input.provider === 'youtube') {
    if (!isVideoKind(input.mediaKind)) return 'alarm';
    if (input.privacy === 'private' || input.privacy === 'unlisted') return 'alarm';
    return youtubeNativeWindow();
  }
  if (input.provider === 'fanvue') return fanvueNativeWindow(publishAt, input.now);
  return facebookNativeWindow(facebookKindOf(input.mediaKind), publishAt, input.now);
}
