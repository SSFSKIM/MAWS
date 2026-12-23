// The code highlighting theme a palette may name for each mode (`codeTheme: { light, dark }`), as MAWS's `--code-*`
// tokens: Shiki's bundled themes, the ones Claude Desktop offers, each loaded when a look first names it. A name MAWS does
// not have keeps the palette's own code colours.
import { bundledThemes } from 'shiki';
import { create } from 'zustand';
import type { Mode, Tokens } from './colours';

const SCOPES: readonly (readonly [token: string, ...scopes: string[]])[] = [
  ['code-keyword', 'keyword.control', 'keyword', 'storage.type', 'storage'],
  ['code-operator', 'keyword.operator', 'keyword'],
  ['code-string', 'string.quoted', 'string'],
  ['code-number', 'constant.numeric', 'constant'],
  ['code-property', 'variable.other.property', 'support.type.property-name', 'variable.other', 'variable'],
  ['code-function', 'entity.name.function', 'entity.name', 'entity'],
  ['code-type', 'entity.name.type', 'support.type', 'support.class', 'entity.name'],
  ['code-invalid', 'invalid.illegal', 'invalid'],
  ['code-variable', 'variable.other', 'variable'],
  ['code-punctuation', 'punctuation.definition', 'punctuation'],
  ['code-comment', 'comment'],
];

interface Rule {
  scope?: string | string[];
  settings?: { foreground?: string };
}

/** The colours a TextMate theme gives MAWS's kinds of word: the longest scope named first wins. */
export function codeTokens(theme: { fg?: string; colors?: Record<string, string>; tokenColors?: Rule[]; settings?: Rule[] }): Tokens {
  const ink = new Map<string, string>();
  for (const { scope, settings } of theme.tokenColors ?? theme.settings ?? []) {
    const names = typeof scope === 'string' ? scope.split(',') : (scope ?? []);
    if (settings?.foreground) for (const name of names) ink.set(name.trim(), settings.foreground);
  }
  const plain = theme.fg ?? theme.colors?.['editor.foreground'];
  const out: Record<string, string> = {};
  for (const [token, ...scopes] of SCOPES) {
    const colour = scopes.map((scope) => ink.get(scope)).find((found) => found !== undefined) ?? (token === 'code-comment' || token === 'code-invalid' ? undefined : plain);
    if (colour !== undefined) out[token] = colour;
  }
  return out;
}

export const useCodeThemes = create<{ loaded: ReadonlyMap<string, Tokens> }>()(() => ({ loaded: new Map() }));
const asked = new Set<string>();

/** The theme a palette names for the mode. */
export function codeThemeOf(colors: unknown, mode: Mode): string | null {
  const named = (colors as { codeTheme?: Partial<Record<Mode, unknown>> } | undefined)?.codeTheme?.[mode];
  return typeof named === 'string' && Object.hasOwn(bundledThemes, named) ? named : null;
}

/** Loads a theme once; `useCodeThemes` has it after. */
export function askCodeTheme(name: string): void {
  if (asked.has(name)) return;
  asked.add(name);
  bundledThemes[name as keyof typeof bundledThemes]().then(
    ({ default: theme }) => useCodeThemes.setState(({ loaded }) => ({ loaded: new Map(loaded).set(name, codeTokens(theme as Parameters<typeof codeTokens>[0])) })),
    (error: unknown) => console.warn(`[look] the code theme ${name} did not load`, error),
  );
}
