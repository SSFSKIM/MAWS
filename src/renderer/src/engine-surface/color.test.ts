// U1 of the mod client repair: a mod's colours follow the theme by name, and its text reads on whatever it stands on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SURFACE_SUPPORT } from '@shared/engine/surface';
import { contrastRatio, flatten } from '@artifacts/design-system/color';
import { MOD } from '../../../../test/support/mod-colours';
import { isColor, Look, rgbOf, THEME } from './color';
import { boxStyle, hovered, PAGE, paperIn, textStyle } from './style';

// The tokens as the app has them, light and dark, a value that names another one followed.
const css = readFileSync(join(__dirname, '../styles/tokens.css'), 'utf8');
const [light, dark] = (() => {
  const read = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]));
  const at = css.search(/\[data-theme="?dark"?\]\s*\{/);
  const day = read(css.slice(0, at));
  return [day, { ...day, ...read(css.slice(at, css.indexOf('}', at))) }];
})();
const lookOf = (tokens: Record<string, string>) => {
  const value = (name: string): string => tokens[name]?.replace(/^var\(--([\w-]+)\)$/, (_, other: string) => value(other)) ?? '';
  return new Look((token) => value(token.slice(2)));
};
const shown = (look: Look, value: string) => rgbOf(value) ?? look.token(/^var\(--([\w-]+)\)$/.exec(value)?.[1] ?? '');

describe.each([['light', light], ['dark', dark]])('a mod’s colours in the %s theme', (_, tokens) => {
  const look = lookOf(tokens);
  const page = look.token('bg')!;
  const reads = (value: string | undefined, ground = page, floor = 4.45) => {
    const ink = shown(look, value ?? 'var(--fg)');
    expect(ink, value).not.toBeNull();
    expect(contrastRatio(ink!, ground), value).toBeGreaterThanOrEqual(floor);
  };

  it('every theme name has a value of the theme', () => {
    for (const name of Object.keys(THEME)) for (const role of ['ink', 'fill'] as const) expect(look.paint(name, role)?.rgb, name).toBeTruthy();
  });

  it('text in any colour reads on the page, and one that already does is as its mod wrote it', () => {
    for (const color of [MOD.clay, MOD.white, MOD.black, MOD.cream, MOD.jade, MOD.yellow, 'ansi256(226)', 'yellow', 'claude', 'warning', 'subtle']) reads(textStyle({ color }, PAGE, look).color as string, page, 2.95);
    const author = paperIn({ backgroundColor: MOD.clay }, PAGE, look);
    expect(textStyle({ color: MOD.white }, author, look).color, 'the mod’s own pair').toBe(MOD.white);
    const kept = tokens === light ? MOD.nearBlack : MOD.nearWhite;
    expect(textStyle({ color: kept }, PAGE, look).color).toBe(kept);
  });

  it('text with no colour of its own, or a dim one, reads on a fill its mod gave', () => {
    for (const backgroundColor of [MOD.clay, MOD.ink, MOD.cream, MOD.mid, 'promptBorder', 'diffAdded', 'diffRemoved', 'success']) {
      const paper = paperIn({ backgroundColor }, PAGE, look);
      expect(paper.ground, backgroundColor).not.toBeNull();
      reads(boxStyle({ backgroundColor }, PAGE, look).color as string, paper.ground!);
      reads(textStyle({ dimColor: true }, paper, look).color as string, paper.ground!, 2.95);
    }
  });

  it('inverse text is the paper on its ink', () => {
    const style = textStyle({ inverse: true, color: MOD.grey }, PAGE, look);
    reads(style.color as string, flatten(rgbOf(style.backgroundColor as string)!, page));
  });
});

describe('a mod’s layout as CSS', () => {
  const look = new Look(() => '');
  it('has a page’s spacing by step and half lines, and whole cells in a mono Box', () => {
    expect(boxStyle({ gap: 'md', padding: 1 }, PAGE, look)).toMatchObject({ rowGap: 'calc(var(--space) * 3)', columnGap: 'calc(var(--space) * 3)', paddingTop: '0.5lh', paddingLeft: '1ch' });
    expect(boxStyle({ mono: true, gap: 'md', padding: 1 }, PAGE, look)).toMatchObject({ rowGap: '1lh', columnGap: '2ch', paddingTop: '1lh', fontFamily: 'var(--font-mono)' });
  });
  it('sizes, places, scrolls and blurs a Box', () => {
    expect(boxStyle({ position: 'absolute', top: 1, left: 6, width: '60%', height: 0.3, blur: 1.2 }, PAGE, look)).toMatchObject({ position: 'absolute', top: '1lh', left: '6ch', width: '60%', height: '0.3lh', filter: 'var(--surface-blur, blur(1.2ch))' });
    const scroll = { overflowX: 'scroll' };
    expect(boxStyle(scroll, PAGE, look)).toMatchObject({ overflowX: 'auto', maxWidth: '100%' });
    expect(textStyle({}, paperIn(scroll, PAGE, look), look)).toMatchObject({ whiteSpace: 'pre', minWidth: 'max-content' });
  });
  it('offsets a Box by part of a cell, as the attach says it does', () => {
    expect(boxStyle({ position: 'absolute', top: 0.5, left: 1.25 }, PAGE, look)).toMatchObject({ top: '0.5lh', left: '1.25ch' });
    expect(SURFACE_SUPPORT.draws.PartCell).toBe(true);
  });
  it('has the terminal’s borders, and none for a name it does not know', () => {
    expect(boxStyle({ borderStyle: 'double', borderColor: MOD.clay }, PAGE, look)).toMatchObject({ borderStyle: 'double', borderWidth: 3, borderColor: MOD.clay });
    expect(boxStyle({ borderStyle: 'constructor' }, PAGE, look).borderStyle).toBeUndefined();
  });
  it('cuts and counts a Text’s lines, and leaves a run in a line without either', () => {
    expect(textStyle({ wrap: 'truncate-middle' }, PAGE, look)).toMatchObject({ whiteSpace: 'pre', textOverflow: 'ellipsis' });
    expect(textStyle({ maxLines: 2 }, PAGE, look)).toMatchObject({ WebkitLineClamp: 2, overflow: 'hidden' });
    expect(textStyle({ maxLines: 2, size: 'title', weight: 'medium' }, PAGE, look, true)).not.toHaveProperty('WebkitLineClamp');
  });
  it('lets a hovered bold outrank the weight at rest', () => {
    expect(textStyle(hovered({ weight: 'regular' }, { bold: true }), PAGE, look).fontWeight).toBe(600);
  });
  it('knows a colour from a word that is none', () => {
    expect(['claude', 'cyanBright', MOD.short, 'ansi256(9)', 'transparent', MOD.spaced].map(isColor)).toEqual([true, true, true, true, true, true]);
    expect(['', 'nocolour', '#ab', 'ansi256(300)', 'url(x)', 'constructor'].map(isColor)).toEqual([false, false, false, false, false, false]);
  });
});
