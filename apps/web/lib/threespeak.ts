export { ThreespeakError } from '@/lib/threespeak-error';
export {
  createThreespeakUploadToken,
  linkThreespeakHivePost,
  type ThreespeakHiveLinkInput,
  type ThreespeakRequestOptions,
  type ThreespeakUploadToken,
} from '@/lib/threespeak-embed';
export {
  extractHashtags,
  loginToThreespeak,
  publishThreespeakUploadedVideo,
  threespeakWatchUrl,
  type PublishThreespeakUploadedInput,
} from '@/lib/threespeak-hive';

export const THREESPEAK_VIDEO_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export function parseMp4DurationSeconds(buffer: Buffer): number | null {
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const size = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > buffer.length) return null;
    if (type === 'moov') return parseMvhd(buffer.subarray(offset + 8, offset + size));
    offset += size;
  }
  return null;
}

function parseMvhd(moov: Buffer): number | null {
  let offset = 0;
  while (offset + 8 <= moov.length) {
    const size = moov.readUInt32BE(offset);
    const type = moov.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > moov.length) return null;
    if (type === 'mvhd') {
      const box = moov.subarray(offset, offset + size);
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
        const duration = box.readBigUInt64BE(32);
        return Number(duration) / timescale;
      }
      return null;
    }
    offset += size;
  }
  return null;
}
