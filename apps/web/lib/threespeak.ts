export { ThreespeakError } from '@/lib/threespeak-error';
export { createThreespeakUploadToken, linkThreespeakHivePost } from '@/lib/threespeak-embed';
export {
  extractHashtags,
  fetchThreespeakProfile,
  loginToThreespeak,
  publishThreespeakUploadedVideo,
  threespeakWatchUrl,
} from '@/lib/threespeak-hive';

export const THREESPEAK_VIDEO_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export const MP4_MAX_BOXES = 1_000;

export function parseMp4DurationSeconds(buffer: Buffer): number | null {
  const moov = findBox(buffer, 'moov');
  if (moov === null) return null;
  const mvhd = findBox(moov.subarray(8), 'mvhd');
  return mvhd === null ? null : mvhdDurationSeconds(mvhd);
}

function findBox(buffer: Buffer, wanted: string): Buffer | null {
  let offset = 0;
  for (let seen = 0; seen < MP4_MAX_BOXES && offset + 8 <= buffer.length; seen += 1) {
    const size = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > buffer.length) return null;
    if (type === wanted) return buffer.subarray(offset, offset + size);
    offset += size;
  }
  return null;
}

function mvhdDurationSeconds(box: Buffer): number | null {
  if (box.length < 9) return null;
  const version = box.readUInt8(8);
  if (version === 0) {
    if (box.length < 28) return null;
    const timescale = box.readUInt32BE(20);
    if (timescale === 0) return null;
    return box.readUInt32BE(24) / timescale;
  }
  if (version === 1) {
    if (box.length < 40) return null;
    const timescale = box.readUInt32BE(28);
    if (timescale === 0) return null;
    return Number(box.readBigUInt64BE(32)) / timescale;
  }
  return null;
}
