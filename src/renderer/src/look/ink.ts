// Colours as numbers, for a look's checks: what a theme's words read like on its grounds, and the least that has to
// change where one does not. No DOM.
import { colorFromHex, contrastRatio, flatten, relativeLuminance, rgbToHex, toSrgb, type Rgb } from '@artifacts/design-system/color';

export { contrastRatio, flatten, type Rgb };

const FUNCTION = /^(rgba?|hsla?)\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)%?\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/i;

/** A colour as MAWS's tokens and a mod's raw colours are written: hex, or the rgb and hsl functions; null for anything else. */
export function readColour(text: string): Rgb | null {
  const written = text.trim();
  if (written === 'transparent') return { r: 0, g: 0, b: 0, alpha: 0 };
  const hex = colorFromHex(written);
  if (hex) return toSrgb(hex);
  const match = FUNCTION.exec(written);
  if (!match) return null;
  const [a, b, c] = [Number(match[2]), Number(match[3]), Number(match[5])] as [number, number, number];
  const alpha = match[6] === undefined ? 1 : Number(match[6]) / (match[7] === '%' ? 100 : 1);
  if (![a, b, c, alpha].every(Number.isFinite)) return null;
  const opacity = Math.min(1, alpha);
  if (match[1]!.toLowerCase().startsWith('hsl')) return { ...toSrgb({ colorSpace: 'hsl', components: [a, Math.min(100, b), Math.min(100, c)] }), alpha: opacity };
  const share = match[4] === '%' ? 100 : 255;
  return { r: Math.min(1, a / share), g: Math.min(1, b / share), b: Math.min(1, c / share), alpha: opacity };
}

export const written = (rgb: Rgb): string => rgbToHex(rgb, true);
export const faded = (rgb: Rgb, alpha: number): Rgb => ({ ...rgb, alpha: rgb.alpha * alpha });

const toward = (from: Rgb, to: number, share: number): Rgb => ({ r: from.r + (to - from.r) * share, g: from.g + (to - from.g) * share, b: from.b + (to - from.b) * share, alpha: 1 });

/** The ink itself where it reads on the ground at `floor`, else its nearest shade toward black or white that does. */
export function legible(ink: Rgb, ground: Rgb, floor: number): Rgb {
  if (contrastRatio(ink, ground) >= floor) return ink;
  const from = flatten(ink, ground);
  const end = relativeLuminance(flatten(ground, { r: 1, g: 1, b: 1, alpha: 1 })) > 0.18 ? 0 : 1; // black reads better on anything lighter
  let [low, high] = [0, 1];
  for (let step = 0; step < 8; step += 1) {
    const middle = (low + high) / 2;
    if (contrastRatio(toward(from, end, middle), ground) >= floor) high = middle;
    else low = middle;
  }
  return toward(from, end, high);
}

/** The hue in degrees; null for a grey. */
export function hueOf({ r, g, b }: Rgb): number | null {
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (span < 0.04) return null;
  const sixth = max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return (sixth * 60 + 360) % 360;
}

/** The black or white that reads better on a colour. */
export const inkOn = (ground: Rgb): Rgb => (relativeLuminance(ground) > 0.18 ? { r: 0, g: 0, b: 0, alpha: 1 } : { r: 1, g: 1, b: 1, alpha: 1 });
