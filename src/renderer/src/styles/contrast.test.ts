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

  try {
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
