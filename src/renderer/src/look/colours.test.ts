import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PAPER, PAPER_DARK_ONLY, UNREADABLE, WRONG_SHAPE } from '../../../../test/support/mod-look';
import { coloursOf, GROUNDS, LEAST, modesOf, TABLE, WORDS, type Mode, type Tokens } from './colours';
import { bundledThemes } from 'shiki';
import { codeThemeOf, codeTokens } from './code-theme';
import { contrastRatio, readColour } from './ink';
import { ownTokens } from './own';

const sheet = document.createElement('style');
beforeAll(() => {
  sheet.textContent = readFileSync(join(__dirname, '../styles/tokens.css'), 'utf8');
  document.head.append(sheet);
});
afterEach(() => document.body.replaceChildren());

const MODES = ['light', 'dark'] as const;
const ratio = (tokens: Tokens, ink: string, ground: string) => contrastRatio(readColour(tokens[ink]!)!, readColour(tokens[ground]!)!);

describe("MAWS's own colours", () => {
  it('are read per mode, whatever the window shows and whatever look is on the root', () => {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.style.setProperty('--bg', 'black');
    const [light, dark] = [ownTokens('light'), ownTokens('dark')];
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.theme;
    expect(light.bg).not.toBe(dark.bg);
    expect([light.bg, dark.bg]).not.toContain('black');
    for (const [token] of TABLE) for (const own of [light, dark]) expect(readColour(own[token] ?? ''), token).not.toBeNull();
  });
});

describe.each(MODES)('a palette, %s', (mode: Mode) => {
  const own = () => ownTokens(mode);

  it('sets every token of the table and reads everywhere', () => {
    const colours = coloursOf(PAPER, mode, own())!;
    expect(colours.refused).toBeNull();
    expect(colours.unknown).toEqual([]);
    for (const [token] of TABLE) expect(colours.tokens[token], token).toMatch(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/);
    for (const word of WORDS) for (const ground of GROUNDS) expect(ratio(colours.tokens, word, ground), `${word} on ${ground}`).toBeGreaterThanOrEqual(LEAST);
    for (const word of ['code-keyword', 'code-string', 'code-comment', 'code-type']) expect(ratio(colours.tokens, word, 'bg-raised'), word).toBeGreaterThanOrEqual(4.49);
    expect(ratio(colours.tokens, 'term-ansi-yellow', 'bg-raised')).toBeGreaterThanOrEqual(2.99);
  });

  it("keeps MAWS's own ground where the palette leaves it out, and says the names it does not know", () => {
    const partial = { inputs: { [mode]: { 'role-accent-600': PAPER.inputs[mode]['role-accent-600'], 'role-accent-300': PAPER.inputs[mode]['role-accent-300'], 'surface-9': PAPER.inputs[mode]['gray-0'], 'gray-10': 'red' } } };
    const colours = coloursOf(partial, mode, own())!;
    expect(colours.tokens.accent).toBeDefined();
    expect(colours.tokens.bg).toBeUndefined();
    expect(colours.unknown).toEqual(['surface-9', 'gray-10']);
  });
});

it('a palette nobody could read is refused with the pair that fails', () => {
  const colours = coloursOf(UNREADABLE, 'light', ownTokens('light'))!;
  expect(colours.refused).toMatchObject({ word: 'fg' });
  expect(colours.refused!.ratio).toBeLessThan(LEAST);
});

it('a palette of names nobody knows sets nothing and is not refused', () => {
  const colours = coloursOf(WRONG_SHAPE, 'light', ownTokens('light'))!;
  expect(colours).toEqual({ tokens: {}, refused: null, unknown: ['gray'], messages: {} });
});

it('names the modes it has colours for', () => {
  expect(modesOf(PAPER)).toEqual(['light', 'dark']);
  expect(modesOf(PAPER_DARK_ONLY)).toEqual(['dark']);
  expect(modesOf(undefined)).toEqual([]);
  expect(coloursOf(PAPER_DARK_ONLY, 'light', ownTokens('light'))).toBeNull();
});

it('a code theme the palette names colours the code, each word readable on the look’s own card', async () => {
  const colors = { ...PAPER, codeTheme: { light: 'nord', dark: 'no-such-theme' } };
  expect(codeThemeOf(colors, 'light')).toBe('nord');
  expect(codeThemeOf(colors, 'dark')).toBeNull();
  const code = codeTokens((await bundledThemes.nord()).default as Parameters<typeof codeTokens>[0]);
  const plain = coloursOf(PAPER, 'light', ownTokens('light'))!.tokens;
  const { tokens } = coloursOf(colors, 'light', ownTokens('light'), code)!;
  expect(tokens['code-keyword']).not.toBe(plain['code-keyword']);
  for (const word of ['code-keyword', 'code-string', 'code-function', 'code-comment']) expect(ratio(tokens, word, 'bg-raised'), word).toBeGreaterThanOrEqual(4.49);
  expect(coloursOf(PAPER, 'dark', ownTokens('dark'), code)!.tokens['code-string']).toBe(code['code-string']!.toLowerCase());
});
