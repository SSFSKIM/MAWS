import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  cssNamesOf,
  generateTokensCss,
  parseTokens,
  serializeTokens,
  validateTokenFile,
  type ColorValue,
  type ResolvedTokens,
} from '../../design-system';
import { defaultAssetNames } from './default-assets';
import { DEFAULT_SYSTEMS, defaultSystem } from './defaults';
import formatReference from './format.md?raw';

const tokensOf = (key: string) => {
  const result = validateTokenFile(defaultSystem(key)!.files['tokens.tokens.json']);
  return { ...result, resolved: result.resolved as ResolvedTokens };
};
const colorAt = (resolved: ResolvedTokens, path: string): ColorValue => {
  const token = resolved.tokens.get(path);
  if (token?.type !== 'color') throw new Error(`${path} is not a resolved colour`);
  return token.value;
};

describe('the bundled default design systems', () => {
  describe.each(DEFAULT_SYSTEMS.map((system) => system.key))('%s', (key) => {
    const system = defaultSystem(key)!;
    const canon = Object.entries(system.files).filter(([path]) => path.startsWith('layouts/') || path.startsWith('components/'));

    it('has a token file that validates with no problem and is already in canonical form', () => {
      const result = validateTokenFile(system.files['tokens.tokens.json']);
      expect(result.problems).toEqual([]);
      expect(serializeTokens(parseTokens(system.files['tokens.tokens.json']).tokens!)).toBe(system.files['tokens.tokens.json']);
    });

    it('meets the contrast floor: body text 4.5 : 1 on both grounds, large text and controls 3 : 1', () => {
      const { resolved } = tokensOf(key);
      const at = (path: string) => colorAt(resolved, path);
      const floor: [string, string, number][] = [
        ['color.text.$root', 'color.bg.$root', 4.5],
        ['color.text.$root', 'color.bg.raised', 4.5],
        ['color.text.muted', 'color.bg.$root', 4.5],
        ['color.text.muted', 'color.bg.raised', 4.5],
        ['color.accent.$root', 'color.bg.$root', 3],
        ['color.accent.text', 'color.accent.$root', 3],
        ...(['ok', 'warn', 'error', 'info'] as const).map((s): [string, string, number] => [`color.status.${s}`, 'color.bg.$root', 3]),
      ];
      for (const [fg, bg, min] of floor) expect(contrastRatio(at(fg), at(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
    });

    it('reads in its canon only the --ds-* names its own tokens.css defines', () => {
      const { tokens } = tokensOf(key);
      const defined = new Set([...generateTokensCss(tokens!).matchAll(/^ {2}(--ds-[\w-]+):/gm)].map((m) => m[1]));
      // The names a system must define (the ledger's) are all there, so a role read in the canon is a defined one.
      for (const token of tokensOf(key).resolved.tokens.values()) for (const name of cssNamesOf(token.path, token.type)) expect(defined).toContain(name);
      for (const [path, text] of canon) {
        for (const [, name] of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/var\((--[\w-]+)/g)) expect(defined, `${path}: ${name}`).toContain(name);
      }
    });

    it('refers from its canon to no asset it does not bundle', () => {
      const assets = new Set(defaultAssetNames(key));
      for (const [path, text] of canon) {
        for (const [, ref] of text.matchAll(/(?:url\(\s*["']?|src=")([^"')\s]+)/g)) {
          expect(ref, path).toMatch(/^assets\//);
          expect(assets, `${path}: ${ref}`).toContain(ref!.slice('assets/'.length));
        }
      }
    });
  });
});

describe('the design system’s format reference', () => {
  const blocks = [...formatReference.matchAll(/^```json\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

  it('gives at least one whole token file as an example, and every one validates', () => {
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) expect(validateTokenFile(block).problems).toEqual([]);
  });
});
