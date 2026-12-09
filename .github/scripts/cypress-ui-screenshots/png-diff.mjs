import { inflateSync } from 'node:zlib';

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const channelsByColorType = new Map([[0, 1], [2, 3], [3, 1], [4, 2], [6, 4]]);
export const pixelDeltaThreshold = 16;
export const changedPixelRatioThreshold = 0.005;

export function decodePng(bytes) {
  if (bytes.length < pngSignature.length || !bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new Error('Not a PNG');
  }
  let offset = pngSignature.length;
  let header = null;
  let palette = null;
  let transparency = null;
  const idat = [];
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (data.length !== length) throw new Error('Truncated PNG');
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (header === null || idat.length === 0) throw new Error('PNG without image data');
  if (header.bitDepth !== 8 || header.interlace !== 0 || !channelsByColorType.has(header.colorType)) {
    throw new Error(`Unsupported PNG format depth=${header.bitDepth} color=${header.colorType} interlace=${header.interlace}`);
  }
  const channels = channelsByColorType.get(header.colorType);
  const stride = header.width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  if (raw.length !== header.height * (stride + 1)) throw new Error('PNG pixel data has an unexpected size');
  const pixels = unfilter(raw, header.width, header.height, channels);
  return { width: header.width, height: header.height, rgba: toRgba(pixels, header, palette, transparency) };
}

function unfilter(raw, width, height, channels) {
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? out[outStart + x - channels] : 0;
      const up = y > 0 ? out[outStart - stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? out[outStart - stride + x - channels] : 0;
      const value = raw[rowStart + x];
      if (filter === 0) out[outStart + x] = value;
      else if (filter === 1) out[outStart + x] = (value + left) & 0xff;
      else if (filter === 2) out[outStart + x] = (value + up) & 0xff;
      else if (filter === 3) out[outStart + x] = (value + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) out[outStart + x] = (value + paeth(left, up, upLeft)) & 0xff;
      else throw new Error(`Unsupported PNG filter ${filter}`);
    }
  }
  return out;
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const upLeftDistance = Math.abs(estimate - upLeft);
  if (leftDistance <= upDistance && leftDistance <= upLeftDistance) return left;
  return upDistance <= upLeftDistance ? up : upLeft;
}

function toRgba(pixels, header, palette, transparency) {
  const count = header.width * header.height;
  const rgba = Buffer.alloc(count * 4);
  for (let index = 0; index < count; index += 1) {
    const target = index * 4;
    if (header.colorType === 6) {
      pixels.copy(rgba, target, index * 4, index * 4 + 4);
    } else if (header.colorType === 2) {
      pixels.copy(rgba, target, index * 3, index * 3 + 3);
      rgba[target + 3] = 255;
    } else if (header.colorType === 0) {
      const gray = pixels[index];
      rgba[target] = gray;
      rgba[target + 1] = gray;
      rgba[target + 2] = gray;
      rgba[target + 3] = 255;
    } else if (header.colorType === 4) {
      const gray = pixels[index * 2];
      rgba[target] = gray;
      rgba[target + 1] = gray;
      rgba[target + 2] = gray;
      rgba[target + 3] = pixels[index * 2 + 1];
    } else {
      const paletteIndex = pixels[index];
      if (palette === null || paletteIndex * 3 + 2 >= palette.length) throw new Error('Palette PNG without a palette entry');
      rgba[target] = palette[paletteIndex * 3];
      rgba[target + 1] = palette[paletteIndex * 3 + 1];
      rgba[target + 2] = palette[paletteIndex * 3 + 2];
      rgba[target + 3] = transparency !== null && paletteIndex < transparency.length ? transparency[paletteIndex] : 255;
    }
  }
  return rgba;
}

export function pixelDiffRatio(before, after) {
  if (before.width !== after.width || before.height !== after.height) return 1;
  const count = before.width * before.height;
  let changed = 0;
  for (let index = 0; index < count; index += 1) {
    const offset = index * 4;
    const delta = Math.max(
      Math.abs(before.rgba[offset] - after.rgba[offset]),
      Math.abs(before.rgba[offset + 1] - after.rgba[offset + 1]),
      Math.abs(before.rgba[offset + 2] - after.rgba[offset + 2]),
      Math.abs(before.rgba[offset + 3] - after.rgba[offset + 3]),
    );
    if (delta > pixelDeltaThreshold) changed += 1;
  }
  return changed / count;
}

export function selectTrulyChangedPairs(before, after, limit = 8) {
  const afterByPath = new Map(after.map((entry) => [entry.path, entry]));
  const candidates = [];
  for (const entry of before) {
    const counterpart = afterByPath.get(entry.path);
    if (counterpart === undefined || counterpart.sha256 === entry.sha256) continue;
    let beforeImage;
    let afterImage;
    try {
      beforeImage = decodePng(entry.contents);
      afterImage = decodePng(counterpart.contents);
    } catch {
      continue;
    }
    const ratio = pixelDiffRatio(beforeImage, afterImage);
    if (ratio < changedPixelRatioThreshold) continue;
    candidates.push({ path: entry.path, before: entry, after: counterpart, pixelDiffRatio: ratio, beforeImage, afterImage });
  }
  candidates.sort((left, right) => right.pixelDiffRatio - left.pixelDiffRatio || left.path.localeCompare(right.path));
  const kept = [];
  for (const candidate of candidates) {
    const duplicate = kept.some((existing) =>
      (existing.before.sha256 === candidate.before.sha256 && existing.after.sha256 === candidate.after.sha256) ||
      (pixelDiffRatio(existing.beforeImage, candidate.beforeImage) < changedPixelRatioThreshold &&
        pixelDiffRatio(existing.afterImage, candidate.afterImage) < changedPixelRatioThreshold));
    if (!duplicate) kept.push(candidate);
    if (kept.length >= limit) break;
  }
  return kept.map(({ beforeImage, afterImage, ...pair }) => pair);
}
