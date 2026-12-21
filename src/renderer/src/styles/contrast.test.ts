import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { colorFromHex, contrastRatio, flatten, toSrgb, type Rgb } from '../../../artifacts/design-system/color';

// The ground under 13px text isn't always the page. Resolve theme aliases before
// compositing row tints, as in Overview, the sidebar, the source editor and Review.
it.each(['light', 'dark'])('keeps secondary text readable over its working surfaces in %s', (theme) => {
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync(join(__dirname, 'tokens.css'), 'utf8');
  const host = document.createElement('div');
  host.dataset.theme = theme;
  const probe = document.createElement('span');
  host.append(probe);
  document.head.append(sheet);
  document.body.append(host);

  function color(token: string): Rgb {
    probe.style.color = `var(--${token})`;
    const value = getComputedStyle(probe).color;
    const hex = colorFromHex(value);
    if (hex) return toSrgb(hex);
    const match = /^rgba?\(([^)]+)\)$/.exec(value);
    if (!match) throw new Error(`Cannot resolve --${token}: ${value}`);
    const [r, g, b, alpha = 1] = match[1].split(',').map(Number);
    return { r: r / 255, g: g / 255, b: b / 255, alpha };
  }

  function check(ink: string, ground: string, tint: string) {
    const ratio = contrastRatio(color(ink), flatten(color(tint), color(ground)));
    expect.soft(ratio, `${ink} on ${ground} + ${tint}`).toBeGreaterThanOrEqual(4.5);
  }

  // sRGB to OKLab and back, as the label's color-mix does
  type Lab = readonly [number, number, number];
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const gam = (v: number) => Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  function oklab({ r, g, b }: Rgb): Lab {
    const [R, G, B] = [lin(r), lin(g), lin(b)];
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  function srgb([L, a, b]: Lab): Rgb {
    const [l, m, s] = [(L + 0.3963377774 * a + 0.2158037573 * b) ** 3, (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, (L - 0.0894841775 * a - 1.291485548 * b) ** 3];
    return { r: gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), g: gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), b: gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s), alpha: 1 };
  }

  try {
    // a finished thought's label, at every warmth it can keep, at rest and pointed at
    for (const own of ['fg-muted', 'fg']) {
      const [from, to] = [oklab(color(own)), oklab(color('warning'))];
      for (let warmth = 0; warmth <= 1; warmth += 0.125) {
        const mixed = srgb([0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * warmth) as unknown as Lab);
        for (const ground of ['bg', 'bg-raised']) expect.soft(contrastRatio(mixed, color(ground)), `${own} at warmth ${warmth} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const ink of ['fg-muted', 'fg-faint', 'info']) check(ink, 'rail', 'bg-active');
    for (const ink of ['code-comment', 'code-meta']) check(ink, 'bg', 'code-line-active-bg');
    for (const tint of ['diff-add-bg', 'diff-del-bg']) {
      check('code-gutter-fg', 'bg', tint);
      check('code-gutter-fg', 'bg-raised', tint);
    }
  } finally {
    host.remove();
    sheet.remove();
  }
});
