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
  host.dataset.theme = theme;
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

  try {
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
  const block = read('tokens.css').split(`[data-theme="${theme}"] {`)[1]!.split('\n}')[0]!;
  const luminance = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3;
  const [, scrim, alpha] = /--scrim: (rgba\([^)]*,([\d.]+)\));/.exec(block)!;
  const page = colorFromHex(/--rail: (#[0-9a-f]{6});/.exec(block)![1]!)!;
  const rail = toSrgb(page);
  expect(luminance(scrim)).toBeLessThan(((rail.r + rail.g + rail.b) / 3) * 255);
  expect(Number(alpha)).toBeGreaterThanOrEqual(0.15);
});
