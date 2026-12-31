import { describe, expect, it } from 'vitest';
import { MP4_MAX_BOXES, parseMp4DurationSeconds } from '@/lib/threespeak';

function box(type: string, body: Buffer = Buffer.alloc(0)): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, body]);
}

function boxes(count: number): Buffer {
  return Buffer.concat(Array.from({ length: count }, () => box('free')));
}

function mvhd(seconds: number): Buffer {
  const body = Buffer.alloc(24);
  body.writeUInt32BE(1000, 12);
  body.writeUInt32BE(seconds * 1000, 16);
  return box('mvhd', body);
}

describe('parseMp4DurationSeconds box limit', () => {
  it('reads the duration when the header is the last box inside the limit', () => {
    const file = Buffer.concat([boxes(MP4_MAX_BOXES - 1), box('moov', Buffer.concat([boxes(MP4_MAX_BOXES - 1), mvhd(45)]))]);
    expect(parseMp4DurationSeconds(file)).toBe(45);
  });

  it('returns null when the file has more top-level boxes than the limit', () => {
    const file = Buffer.concat([boxes(MP4_MAX_BOXES), box('moov', mvhd(45))]);
    expect(parseMp4DurationSeconds(file)).toBeNull();
  });

  it('returns null when the movie header has more boxes than the limit', () => {
    const file = box('moov', Buffer.concat([boxes(MP4_MAX_BOXES), mvhd(45)]));
    expect(parseMp4DurationSeconds(file)).toBeNull();
  });
});
