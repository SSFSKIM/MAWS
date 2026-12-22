// A PNG's pixels, for a case that reads a capture: Chromium's and Electron's captures are 8-bit, non-interlaced RGB or
// RGBA, and nothing else is read.
import { inflateSync } from 'node:zlib';

// An 8-bit, non-interlaced RGB or RGBA PNG's pixels (what Chromium's capture encodes), each row's filter undone.
export function decodePng(png: Buffer): { width: number; height: number; channels: number; pixels: Buffer } {
  const signature = '89504e470d0a1a0a';
  if (png.length < 33 || png.subarray(0, 8).toString('hex') !== signature) throw new Error('not a PNG');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const [depth, colourType, , , interlace] = png.subarray(24, 29);
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : 0;
  if (depth !== 8 || channels === 0 || interlace !== 0) throw new Error(`a PNG this reader does not decode (bit depth ${depth}, colour type ${colourType}, interlace ${interlace})`);
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString('ascii', at + 4, at + 8);
    if (type === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const data = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)]!;
    const line = data.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? pixels[y * stride + i - channels]! : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + i]! : 0;
      const c = i >= channels && y > 0 ? pixels[(y - 1) * stride + i - channels]! : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predicted = [0, a, b, Math.floor((a + b) / 2), paeth][filter];
      if (predicted === undefined) throw new Error(`a PNG row with filter ${filter}`);
      pixels[y * stride + i] = (line[i]! + predicted) & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

/**
 * The ink inside `box` (in the picture's pixels, held to the picture): the pixels that differ in some channel by more
 * than `threshold` from the box's own most common colour, its background. What lies outside the box counts for nothing.
 */
export function inkWithin(png: Buffer, box: { x: number; y: number; width: number; height: number }, threshold = 48): number {
  const { width, height, channels, pixels } = decodePng(png);
  const [x0, x1] = [Math.max(0, Math.floor(box.x)), Math.min(width, Math.ceil(box.x + box.width))];
  const [y0, y1] = [Math.max(0, Math.floor(box.y)), Math.min(height, Math.ceil(box.y + box.height))];
  if (x1 <= x0 || y1 <= y0) return 0;
  const counts = new Map<number, number>();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const at = (y * width + x) * channels;
      const key = (pixels[at]! << 16) | (pixels[at + 1]! << 8) | pixels[at + 2]!;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const background = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
  const bg = [(background >> 16) & 0xff, (background >> 8) & 0xff, background & 0xff];
  let ink = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const at = (y * width + x) * channels;
      if (Math.max(Math.abs(pixels[at]! - bg[0]!), Math.abs(pixels[at + 1]! - bg[1]!), Math.abs(pixels[at + 2]! - bg[2]!)) > threshold) ink++;
    }
  }
  return ink;
}
