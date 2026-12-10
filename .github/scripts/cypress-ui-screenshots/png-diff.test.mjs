import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

import { decodePng, pixelDiffRatio, selectTrulyChangedPairs } from './png-diff.mjs';

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const chunk = (type, data) => {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([header, body, crc]);
};

const encodeRgba = (width, height, pixelAt) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y);
      const offset = y * (width * 4 + 1) + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }
  return Buffer.concat([pngSignature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

const solid = (width, height, rgba) => encodeRgba(width, height, () => rgba);
const entry = (path, contents) => ({ path, contents, bytes: contents.length, sha256: createHash('sha256').update(contents).digest('hex') });

describe('decodePng', () => {
  it('decodes an RGBA PNG to raw pixels', () => {
    const image = decodePng(encodeRgba(2, 1, (x) => (x === 0 ? [10, 20, 30, 255] : [200, 100, 50, 128])));
    assert.equal(image.width, 2);
    assert.equal(image.height, 1);
    assert.deepEqual([...image.rgba], [10, 20, 30, 255, 200, 100, 50, 128]);
  });

  it('rejects bytes that are not a PNG', () => {
    assert.throws(() => decodePng(Buffer.from('not a png at all')), /Not a PNG/);
  });
});

describe('pixelDiffRatio', () => {
  it('counts only pixels whose channel delta exceeds the noise threshold', () => {
    const before = decodePng(solid(10, 10, [100, 100, 100, 255]));
    const smallShift = decodePng(solid(10, 10, [110, 100, 100, 255]));
    const bigShift = decodePng(encodeRgba(10, 10, (x) => (x < 5 ? [200, 100, 100, 255] : [100, 100, 100, 255])));
    assert.equal(pixelDiffRatio(before, smallShift), 0);
    assert.equal(pixelDiffRatio(before, bigShift), 0.5);
  });

  it('treats a size change as fully changed', () => {
    assert.equal(pixelDiffRatio(decodePng(solid(2, 2, [0, 0, 0, 255])), decodePng(solid(3, 2, [0, 0, 0, 255]))), 1);
  });
});

describe('selectTrulyChangedPairs', () => {
  const white = solid(100, 100, [255, 255, 255, 255]);
  const noise = encodeRgba(100, 100, (x, y) => (x === 0 && y < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const changed = encodeRgba(100, 100, (x) => (x < 20 ? [0, 0, 0, 255] : [255, 255, 255, 255]));

  it('drops sub-threshold noise and keeps real changes ranked by pixel diff', () => {
    const pairs = selectTrulyChangedPairs(
      [entry('noise.png', white), entry('real.png', white), entry('same.png', white)],
      [entry('noise.png', noise), entry('real.png', changed), entry('same.png', white)],
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['real.png']);
    assert.equal(pairs[0].pixelDiffRatio, 0.2);
  });

  it('excludes a 0.72% drawer-shift diff and keeps a diff above 1%', () => {
    const drawerShift = encodeRgba(100, 100, (x, y) => (y === 0 && x < 72 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const aboveThreshold = encodeRgba(100, 100, (x, y) => (y === 0 && x < 50 || y === 1 && x < 51 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const pairs = selectTrulyChangedPairs(
      [entry('drawer.png', white), entry('real.png', white)],
      [entry('drawer.png', drawerShift), entry('real.png', aboveThreshold)],
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['real.png']);
    assert.equal(pairs[0].pixelDiffRatio, 0.0101);
  });

  it('dedupes pairs with identical before and after images', () => {
    const pairs = selectTrulyChangedPairs(
      [entry('a.png', white), entry('b.png', white)],
      [entry('a.png', changed), entry('b.png', changed)],
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['a.png']);
  });

  it('dedupes near-identical pairs', () => {
    const nearChanged = encodeRgba(100, 100, (x, y) => (x < 20 || (x === 99 && y === 99) ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const other = encodeRgba(100, 100, (x) => (x >= 80 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const pairs = selectTrulyChangedPairs(
      [entry('a.png', white), entry('b.png', white), entry('c.png', white)],
      [entry('a.png', changed), entry('b.png', nearChanged), entry('c.png', other)],
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['b.png', 'c.png']);
  });

  it('caps the gallery at the limit', () => {
    const other = encodeRgba(100, 100, (x) => (x >= 80 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const pairs = selectTrulyChangedPairs(
      [entry('a.png', white), entry('c.png', white)],
      [entry('a.png', changed), entry('c.png', other)],
      1,
    );
    assert.deepEqual(pairs.map((pair) => pair.path), ['a.png']);
  });

  it('ignores one-sided and undecodable screenshots', () => {
    const pairs = selectTrulyChangedPairs(
      [entry('only-before.png', white), entry('broken.png', white)],
      [entry('only-after.png', changed), entry('broken.png', Buffer.from('garbage bytes here'))],
    );
    assert.deepEqual(pairs, []);
  });
});
