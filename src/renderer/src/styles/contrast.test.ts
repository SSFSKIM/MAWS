import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getDiffViewHighlighter } from '@git-diff-view/shiki';
import { expect, it } from 'vitest';
import { colorFromHex, contrastRatio, flatten, toSrgb, type Rgb } from '../../../artifacts/design-system/color';

const read = (path: string) => readFileSync(join(__dirname, path), 'utf8');
// Review draws its code with a highlighter of its own, whose theme colours are not the app's tokens: its library's sheet,
// then the app's over it, as FileBody imports them.
const DIFF_SHEETS = [read('../../../../node_modules/@git-diff-view/react/styles/diff-view.css'), read('../tools/code/code.css').replace(/@import[^;]+;/g, '')];

// The ground under 13px text isn't always the page. Resolve theme aliases before
// compositing row tints, as in Overview, the sidebar, the source editor and Review's gutter and comments.
it.each(['light', 'dark'])('keeps secondary text readable over its working surfaces in %s', async (theme) => {
  const sheet = document.createElement('style');
  sheet.textContent = [read('tokens.css'), ...DIFF_SHEETS].join('\n');
  const host = document.createElement('div');
  host.dataset.ownLook = theme;
  const probe = document.createElement('span');
  host.append(probe);
  document.head.append(sheet);
  document.body.append(host);

  function color(token: string): Rgb {
    probe.style.color = `var(--${token})`;
    return drawn(probe, `--${token}`);
  }

  function drawn(element: Element, name: string): Rgb {
    const value = getComputedStyle(element).color;
    const hex = colorFromHex(value);
    if (hex) return toSrgb(hex);
    const match = /^rgba?\(([^)]+)\)$/.exec(value);
    if (!match) throw new Error(`Cannot resolve ${name}: ${value}`);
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
      const [from, to] = [oklab(color(own)), oklab(color('thinking-warm'))];
      for (let warmth = 0; warmth <= 1; warmth += 0.125) {
        const mixed = srgb([0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * warmth) as unknown as Lab);
        for (const ground of ['bg', 'bg-raised']) expect.soft(contrastRatio(mixed, color(ground)), `${own} at warmth ${warmth} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        // and told from the plain words from a quarter on (12 s): 0.035 in OKLab, near twice the least difference seen
        if (own === 'fg-muted' && warmth >= 0.25) expect.soft(Math.hypot(...[0, 1, 2].map((i) => (to[i] - from[i]) * warmth)), `warmth ${warmth} beside plain words`).toBeGreaterThanOrEqual(0.035);
      }
    }
    for (const ground of ['bg', 'bg-raised', 'bg-overlay']) expect.soft(contrastRatio(color('compaction'), color(ground)), `compaction on ${ground}`).toBeGreaterThanOrEqual(4.5);
    for (const ink of ['fg-muted', 'fg-faint', 'info']) check(ink, 'rail', 'bg-active');
    for (const ink of ['code-comment', 'code-meta']) check(ink, 'bg', 'code-line-active-bg');
    for (const tint of ['diff-add-bg', 'diff-del-bg']) {
      check('code-gutter-fg', 'bg', tint);
      check('code-gutter-fg', 'bg-raised', tint);
    }

    // a comment as the highlighter writes it, in Review's own markup
    const highlighter = await getDiffViewHighlighter();
    const style = (node: unknown): string | null => {
      const { type, properties, children = [] } = node as { type: string; properties?: { style?: string }; children?: unknown[] };
      if (type === 'element' && properties?.style && JSON.stringify(children).includes('why it waits') && !JSON.stringify(children).includes('"style"')) return properties.style;
      return children.map(style).find((found) => found !== null) ?? null;
    };
    const review = document.createElement('div');
    review.className = 'review-diff';
    review.innerHTML = `<div class="diff-tailwindcss-wrapper" data-theme="${theme}"><div class="diff-style-root"><span class="diff-line-syntax-raw"><span style="${style(highlighter.getAST('// why it waits\n', 'a.ts', 'ts'))}">why it waits</span></span></div></div>`;
    host.append(review);
    const comment = review.querySelector('.diff-line-syntax-raw span')!;
    expect(comment.getAttribute('style')).toMatch(/--diff-view-dark:\s*#/);
    for (const tint of ['code-line-active-bg', 'diff-add-bg', 'diff-del-bg']) {
      expect.soft(contrastRatio(drawn(comment, 'a comment in Review'), flatten(color(tint), color('bg'))), `a comment in Review on ${tint}`).toBeGreaterThanOrEqual(4.5);
    }
  } finally {
    host.remove();
    sheet.remove();
  }
});

// A page behind a dialog recedes: its scrim is darker than the page in either theme (a tint of the ink lightens a dark one).
it.each(['light', 'dark'])('the scrim darkens the page in %s', (theme) => {
  const block = read('tokens.css').split(theme === 'light' ? '\n[data-own-look] {' : ':root[data-theme="dark"] {')[1]!.split('\n}')[0]!;
  const luminance = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3;
  const [, scrim, alpha] = /--scrim: (rgba\([^)]*,([\d.]+)\));/.exec(block)!;
  const page = colorFromHex(/--rail: (#[0-9a-f]{6});/.exec(block)![1]!)!;
  const rail = toSrgb(page);
  expect(luminance(scrim)).toBeLessThan(((rail.r + rail.g + rail.b) / 3) * 255);
  expect(Number(alpha)).toBeGreaterThanOrEqual(0.15);
});
