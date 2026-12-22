// The panel between a scene and the words over it (mod client repair, U6). A look may say how it is frosted (`glass`);
// MAWS then makes it as thick as its own words need on what lies behind, and no thicker, so a scene stays a scene. What
// lies behind is known for a still ground and measured for a drawing, from one small painting of it.
import { useEffect, useState } from 'react';
import type { Tokens } from './colours';
import { contrastRatio, flatten, readColour, type Rgb } from './ink';
import type { Glass } from './looks';
import { svgUrl } from './scene';

// What the conversation's words need over a scene, softer than the page's own floors: the scene moves behind them
const NEEDS = [['fg', 5.5], ['fg-muted', 3.8], ['fg-faint', 3]] as const;
const MOST = 0.94;
const UNMEASURED = 0.84;

export interface Veil {
  colour: Rgb;
  opacity: number;
  blur: number;
}

/** The words that a scene of `behind` colours lets be read, over a veil of `colour` at `opacity`. */
const reads = (tokens: Tokens, colour: Rgb, opacity: number, behind: readonly Rgb[]): boolean =>
  NEEDS.every(([word, least]) => {
    const ink = readColour(tokens[word] ?? '');
    if (ink === null) return true;
    // a palette whose own page gives a word less than this is held to what its page gives
    const floor = Math.min(least, contrastRatio(ink, colour) * 0.96);
    return behind.every((under) => contrastRatio(ink, flatten({ ...colour, alpha: opacity }, under)) >= floor);
  });

export function veilOf(tokens: Tokens, glass: Glass | false | undefined, behind: readonly Rgb[] | null): Veil {
  const page = readColour(tokens.bg ?? '') ?? { r: 1, g: 1, b: 1, alpha: 1 };
  const asked = glass === false || glass === undefined ? {} : glass;
  const within = (value: unknown, most: number, own: number) => (typeof value === 'number' && value >= 0 && value <= most ? value : own);
  const blur = glass === false || glass === undefined ? 0 : within(asked.blur, 64, 16);
  const least = glass === false || glass === undefined ? 0 : within(asked.opacity, 1, 0.6);
  const tint = typeof asked.tint === 'string' ? readColour(asked.tint) : null;
  // a tint the words cannot be read on is not used
  const colour = tint && reads(tokens, { ...tint, alpha: 1 }, 1, [page]) && NEEDS.every(([word, floor]) => contrastRatio(readColour(tokens[word] ?? '') ?? page, tint) >= Math.min(floor, 3)) ? { ...tint, alpha: 1 } : page;
  if (behind === null) return { colour, opacity: Math.max(least, UNMEASURED), blur };
  for (let opacity = least; opacity < MOST; opacity += 0.04) if (reads(tokens, colour, opacity, behind)) return { colour, opacity: Math.round(opacity * 100) / 100, blur };
  return { colour, opacity: Math.max(least, MOST), blur };
}

const SIDE = 24;
/** The colours of a drawing over the page, from a small painting; null where it could not be painted. */
export async function coloursBehind(source: string, page: Rgb): Promise<readonly Rgb[] | null> {
  const image = new Image();
  image.width = SIDE;
  image.height = SIDE;
  image.src = svgUrl(source);
  try {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = SIDE;
    canvas.height = SIDE;
    const paint = canvas.getContext('2d', { willReadFrequently: true });
    if (!paint) return null;
    paint.drawImage(image, 0, 0, SIDE, SIDE);
    const { data } = paint.getImageData(0, 0, SIDE, SIDE);
    const seen = new Map<number, Rgb>();
    for (let at = 0; at < data.length; at += 4) {
      const [r, g, b, alpha] = [data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!];
      seen.set(((r >> 4) << 12) | ((g >> 4) << 8) | ((b >> 4) << 4) | (alpha >> 4), flatten({ r: r / 255, g: g / 255, b: b / 255, alpha: alpha / 255 }, page));
    }
    return [...seen.values()];
  } catch {
    return null;
  }
}

/** The veil for a drawing: thick until its colours are measured. */
export function useVeil(tokens: Tokens, glass: Glass | false | undefined, colours: readonly Rgb[] | undefined, svg: string | undefined): Veil {
  const [measured, setMeasured] = useState<{ svg: string; colours: readonly Rgb[] | null } | null>(null);
  const page = tokens.bg ?? '';
  useEffect(() => {
    if (svg === undefined) return;
    let current = true;
    void coloursBehind(svg, readColour(page) ?? { r: 1, g: 1, b: 1, alpha: 1 }).then((found) => current && setMeasured({ svg, colours: found }));
    return () => {
      current = false;
    };
  }, [svg, page]);
  return veilOf(tokens, glass, colours ?? (measured !== null && measured.svg === svg ? measured.colours : null));
}
