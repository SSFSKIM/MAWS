// A mod's palette (`$.theme.set({ colors })`) as MAWS's own tokens. The palette names Claude Desktop's design system:
// a ramp of greys, five roles and the git states, six-digit hex, for light, for dark or for both (the engine's
// `ThemeColors`; the example a mod copies, `make-colors.js`, writes about a hundred names per mode). `TABLE` is the one
// place those names meet MAWS's tokens. A token whose names the palette leaves out keeps MAWS's own colour; a name the
// table's design system does not have changes nothing, as in Desktop, and is said once in the log (`unknown`).
//
// Desktop's surfaces are surface-0 to surface-3 (menus), each as light as the last or lighter, in both modes. MAWS's
// grounds stand in the same order: the sidebar, the page, what is raised on it, what floats over it.
//
// The words are checked once per theme and mode, on MAWS's grounds: one under 3 to 1 (Desktop's floor) refuses the whole
// look, with the reason. Code and the terminal's colours, which a palette sets only through its roles, are moved to the
// nearest shade that reads instead.
import { contrastRatio, faded, flatten, hueOf, inkOn, legible, readColour, written, type Rgb } from './ink';

export type Mode = 'light' | 'dark';
export type Tokens = Readonly<Record<string, string>>;

const GREYS = '0 10 20 30 40 50 60 70 80 90 100 150 200 250 300 350 400 450 500 550 600 650 700 750 800 810 820 830 840 850 860 870 880 890 900';
const listed = (prefix: string, names: string): string[] => names.split(' ').map((name) => `${prefix}${name}`);
export const MESSAGE_COLOURS = ['bg-user-message', 'text-user-message', 'bg-assistant-message', 'text-assistant-message'] as const;
/** Every name Desktop's design system takes. */
export const DESIGN_NAMES: ReadonlySet<string> = new Set([
  ...listed('gray-', GREYS),
  ...['accent', 'danger', 'success', 'warning', 'pro'].flatMap((role) => listed(`role-${role}-`, '50 100 200 250 300 400 450 600 700 800 850 fill fill-hover on')),
  'role-tooltip-bg', 'role-tooltip-fg', 'fill-git-added', 'fill-git-modified',
  ...listed('text-git-', 'added removed modified merged closed conflicting draft'),
  ...MESSAGE_COLOURS,
]);

// `name`, or `name/percent` for a share of it, or a choice in order with `|`
type Recipe = string;
type Row = readonly [token: string, light: Recipe, dark: Recipe];
const both = (token: string, recipe: Recipe): Row => [token, recipe, recipe];
export const TABLE: readonly Row[] = [
  // the grounds
  ['rail', 'gray-20', 'gray-900'],
  ['bg', 'gray-10', 'gray-850'],
  ['bg-raised', 'gray-0', 'gray-830'],
  ['bg-overlay', 'gray-0', 'gray-800'],
  // the ink, whole and in shares
  ['fg', 'gray-900', 'gray-50'],
  ['fg-muted', 'gray-600', 'gray-200'],
  both('fg-faint', 'gray-400'),
  ['bg-hover', 'gray-900/5.5', 'gray-0/6'],
  ['bg-active', 'gray-900/9.5', 'gray-0/10.5'],
  ['border', 'gray-900/11', 'gray-0/10.5'],
  ['border-strong', 'gray-900/21', 'gray-0/22'],
  ['bg-user-message', 'bg-user-message|gray-900/5.5', 'bg-user-message|gray-0/7.5'],
  ['code-line-active-bg', 'gray-900/3.5', 'gray-0/4'],
  ['code-conflict-base-bg', 'gray-900/6', 'gray-0/6'],
  both('shimmer-highlight', 'gray-0/75'),
  // the roles
  ['accent', 'role-accent-600', 'role-accent-300'],
  ['accent-soft', 'role-accent-450/12', 'role-accent-450/15'],
  ['focus', 'role-accent-600', 'role-accent-300'],
  ['find-mark', 'role-accent-450/26', 'role-accent-450/30'],
  ['find-current', 'role-accent-600', 'role-accent-300'],
  ['success', 'role-success-600', 'role-success-250'],
  ['warning', 'role-warning-600', 'role-warning-300'],
  ['danger', 'role-danger-600', 'role-danger-250'],
  ['info', 'role-pro-600', 'role-pro-300'],
  ['thinking-warm', 'role-warning-600', 'role-warning-300'],
  ['compaction', 'role-pro-600', 'role-pro-300'],
  ['diff-add-bg', 'text-git-added/14|role-success-450/14', 'text-git-added/15|role-success-450/16'],
  ['diff-del-bg', 'text-git-removed/12|role-danger-450/12', 'text-git-removed/16|role-danger-450/16'],
  // code, as Desktop colours it: keywords by the accent, strings by success, literals by pro, names by danger,
  // parameters by warning
  ['code-keyword', 'role-accent-600', 'role-accent-300'],
  ['code-operator', 'role-accent-600', 'role-accent-300'],
  ['code-string', 'role-success-600', 'role-success-250'],
  ['code-number', 'role-pro-600', 'role-pro-300'],
  ['code-property', 'role-pro-600', 'role-pro-300'],
  ['code-function', 'role-danger-600', 'role-danger-250'],
  ['code-type', 'role-warning-600', 'role-warning-300'],
  ['code-invalid', 'role-danger-700', 'role-danger-300'],
  ['code-variable', 'gray-900', 'gray-50'],
  ['code-punctuation', 'gray-600', 'gray-200'],
  both('code-comment', 'gray-400'),
  both('code-meta', 'gray-400'),
  ['code-selection-bg', 'role-accent-450/20', 'role-accent-450/28'],
  ['code-conflict-mine-bg', 'role-accent-450/12', 'role-accent-450/15'],
  ['code-conflict-theirs-bg', 'role-success-450/12', 'role-success-450/13'],
  // the terminal: its page and its words are the raised ground's (tokens.css), its sixteen colours the roles
  ['term-cursor-fg', 'gray-0', 'gray-900'],
  ['term-selection', 'role-accent-450/25', 'role-accent-450/30'],
  both('term-ansi-black', 'gray-900'),
  ['term-ansi-red', 'role-danger-600', 'role-danger-300'],
  ['term-ansi-green', 'role-success-600', 'role-success-400'],
  ['term-ansi-yellow', 'role-warning-600', 'role-warning-250'],
  ['term-ansi-magenta', 'role-pro-600', 'role-pro-300'],
  ['term-ansi-white', 'gray-600', 'gray-250'],
  ['term-ansi-bright-black', 'gray-500', 'gray-450'],
  ['term-ansi-bright-red', 'role-danger-450', 'role-danger-250'],
  ['term-ansi-bright-green', 'role-success-450', 'role-success-250'],
  ['term-ansi-bright-yellow', 'role-warning-300', 'role-warning-200'],
  ['term-ansi-bright-magenta', 'role-pro-450', 'role-pro-250'],
  ['term-ansi-bright-white', 'gray-250', 'gray-50'],
];
// Blue is the accent only where the accent is a blue: a program that writes in blue means blue. Cyan has no role.
const BLUES: readonly Row[] = [
  ['term-ansi-blue', 'role-accent-600', 'role-accent-300'],
  ['term-ansi-bright-blue', 'role-accent-450', 'role-accent-250'],
];
const isBlue = (rgb: Rgb): boolean => {
  const hue = hueOf(rgb);
  return hue !== null && hue >= 190 && hue <= 255;
};
// Words of the page, and the ones only code and programs write, each read on its own ground
export const GROUNDS = ['bg', 'rail', 'bg-raised', 'bg-overlay'] as const;
export const WORDS = ['fg', 'fg-muted', 'fg-faint', 'accent', 'success', 'warning', 'danger', 'info'] as const;
export type Ground = (typeof GROUNDS)[number];
export type Word = (typeof WORDS)[number];
const CODE = /^code-(keyword|operator|string|number|property|function|type|invalid|variable|punctuation|comment|meta)$/;
const PROGRAM = /^term-ansi-(bright-)?(red|green|yellow|blue|magenta|cyan)$/;
export const LEAST = 3;
/** Every colour of MAWS's a look can move, or is checked against. */
export const MOVED: readonly string[] = [...TABLE.map(([token]) => token), ...BLUES.map(([token]) => token), 'scrim', 'term-ansi-cyan', 'term-ansi-bright-cyan', 'shadow-composer', 'shadow-float', 'shadow-strip'];

export interface Refusal {
  word: Word;
  ground: Ground;
  ratio: number;
}
export interface Colours {
  tokens: Tokens; // what the palette sets, by token name
  refused: Refusal | null; // the least readable pair, where one is under the floor
  unknown: readonly string[]; // names the design system does not have
  messages: MessageColours; // the four Desktop reads for messages with no `style`
}
export interface MessageColours {
  'bg-user-message'?: string; // with its own words only: the token of the same name is read with the page's
  'text-user-message'?: string;
  'bg-assistant-message'?: string;
  'text-assistant-message'?: string;
}

// The names a still ground or a style may use for a colour (`ThemeColorName`), as MAWS's tokens under the look: Desktop's
// four surfaces, its text, and each role's fill, text, wash and edge.
const NAMED: Readonly<Record<string, readonly [token: string, percent?: number]>> = {
  'surface-0': ['rail'], 'surface-1': ['bg'], 'surface-2': ['bg-raised'], 'surface-3': ['bg-overlay'],
  'text-primary': ['fg'], 'text-secondary': ['fg-muted'], 'text-muted': ['fg-faint'], 'text-disabled': ['fg-faint', 60],
  'fill-primary': ['fg'], 'on-primary': ['bg'],
  border: ['border'], 'border-strong': ['border-strong'], 'border-stronger': ['fg', 34],
};
const ROLES: Readonly<Record<string, string>> = { accent: 'accent', danger: 'danger', success: 'success', warning: 'warning', pro: 'info' };

/** A colour as a look writes it: raw, a palette name, or one of the four message colours. Null: not one. */
export function namedColour(text: unknown, tokens: Tokens, messages: MessageColours = {}): Rgb | null {
  if (typeof text !== 'string') return null;
  const token = (name: string, percent = 100): Rgb | null => {
    const rgb = readColour(tokens[name] ?? '');
    return rgb && percent !== 100 ? faded(rgb, percent / 100) : rgb;
  };
  const named = Object.hasOwn(NAMED, text) ? NAMED[text] : undefined;
  if (named) return token(...named);
  if ((MESSAGE_COLOURS as readonly string[]).includes(text)) {
    return readColour(messages[text as keyof MessageColours] ?? '') ?? token(text === 'bg-user-message' ? text : text.startsWith('bg-') ? 'bg-raised' : 'fg');
  }
  const [, part, role] = /^(fill|text|bg|on|border)-(accent|danger|success|warning|pro)$/.exec(text) ?? [];
  if (part === undefined || role === undefined) return readColour(text);
  const rgb = token(ROLES[role]!);
  return rgb && (part === 'on' ? inkOn(rgb) : part === 'bg' ? faded(rgb, 0.12) : part === 'border' ? faded(rgb, 0.3) : rgb);
}

const HEX = /^#[0-9a-f]{6}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The modes a palette has colours for: one alone also names the mode the window takes. */
export function modesOf(colors: unknown): readonly Mode[] {
  const inputs = isRecord(colors) && isRecord(colors.inputs) ? colors.inputs : {};
  return (['light', 'dark'] as const).filter((mode) => isRecord(inputs[mode]));
}

/**
 * A palette's colours for one mode, over `own`, MAWS's token values in that mode (`own.ts`). `code`: the `--code-*`
 * colours of the highlighting theme it names, where MAWS has it (`code-theme.ts`). Null: it sets none.
 */
export function coloursOf(colors: unknown, mode: Mode, own: Tokens, code: Tokens = {}): Colours | null {
  if (!isRecord(colors) || !isRecord(colors.inputs)) return null;
  const inputs = colors.inputs[mode];
  if (!isRecord(inputs)) return null;
  const given = new Map<string, Rgb>();
  const unknown: string[] = [];
  for (const [name, value] of Object.entries(inputs)) {
    const rgb = DESIGN_NAMES.has(name) && typeof value === 'string' && HEX.test(value) ? readColour(value) : null;
    if (rgb) given.set(name, rgb);
    else unknown.push(name);
  }
  if (given.size === 0) return { tokens: {}, refused: null, unknown, messages: {} };

  const cook = (recipe: Recipe): Rgb | null => {
    for (const choice of recipe.split('|')) {
      const [name, share] = choice.split('/') as [string, string?];
      const rgb = given.get(name);
      if (rgb) return share === undefined ? rgb : faded(rgb, Number(share) / 100);
    }
    return null;
  };
  const set = new Map<string, Rgb>();
  const put = (rows: readonly Row[]) => {
    for (const [token, light, dark] of rows) {
      const rgb = cook(mode === 'light' ? light : dark);
      if (rgb) set.set(token, rgb);
    }
  };
  put(TABLE);
  const accent = given.get('role-accent-450');
  if (accent && isBlue(accent)) put(BLUES);

  for (const [token, value] of Object.entries(code)) {
    const rgb = readColour(value);
    if (rgb) set.set(token, rgb);
  }

  // the value a token has under this palette: its own, or MAWS's; null where the page has none (no stylesheet)
  const now = (token: string): Rgb | null => set.get(token) ?? readColour(own[token] ?? '');

  if (colors.contrast === 'more') {
    const ink = now('fg');
    if (ink) set.set('border', faded(ink, 0.3)).set('border-strong', faded(ink, 0.55)).set('focus', ink);
    const quiet = now('fg-muted');
    if (quiet) set.set('fg-faint', quiet);
  }

  // Code and programs: read on the raised ground and the page, MAWS's own colours too where the ground moved under them
  const page = now('bg');
  const raised = now('bg-raised');
  if (page && raised)
    for (const token of new Set([...Object.keys(own), ...set.keys()])) {
      const floor = CODE.test(token) ? 4.5 : PROGRAM.test(token) ? LEAST : 0;
      const rgb = floor === 0 ? null : now(token);
      if (!rgb) continue;
      const read = legible(legible(rgb, raised, floor), page, floor);
      if (read !== rgb) set.set(token, read);
    }

  let refused: Refusal | null = null;
  for (const word of WORDS)
    for (const ground of GROUNDS) {
      if (!set.has(word) && !set.has(ground)) continue; // MAWS's own on MAWS's own
      const [ink, under] = [now(word), now(ground)];
      const ratio = ink && under ? contrastRatio(ink, under) : Infinity;
      if (ratio < LEAST && (refused === null || ratio < refused.ratio)) refused = { word, ground, ratio };
    }

  // A message colour nobody could read is left out alone, as a rule of the look's `style` is
  const messages: MessageColours = {};
  const fg = now('fg');
  if (page && fg) {
    const reads = (ink: Rgb | undefined, ground: Rgb) => contrastRatio(ink ?? fg, ground) >= LEAST;
    const [user, reply, said] = [given.get('text-user-message'), given.get('bg-assistant-message'), given.get('text-assistant-message')];
    const bubble = now('bg-user-message');
    if (bubble && user && reads(user, flatten(bubble, page))) {
      messages['bg-user-message'] = written(bubble);
      messages['text-user-message'] = written(user);
    }
    // /btw and a channel's entries write on the token in the page's own ink
    if (bubble && !reads(undefined, flatten(bubble, page))) set.set('bg-user-message', faded(fg, 0.06));
    if ((reply || said) && reads(said, reply ?? page)) {
      if (reply) messages['bg-assistant-message'] = written(reply);
      if (said) messages['text-assistant-message'] = written(said);
    }
  }

  const tokens = Object.fromEntries([...set].map(([token, rgb]) => [token, written(rgb)]));
  const ink = given.get(mode === 'light' ? 'gray-900' : 'gray-0');
  return { tokens: ink ? { ...tokens, ...shadowsOf(ink, mode) } : tokens, refused, unknown, messages };
}

// The edges and lifts of tokens.css, in the palette's own ink (in the dark, a lift is black whatever the ink)
function shadowsOf(ink: Rgb, mode: Mode): Tokens {
  const at = (percent: number) => written(faded(ink, percent / 100));
  const black = (percent: number) => written({ r: 0, g: 0, b: 0, alpha: percent / 100 });
  return mode === 'light'
    ? {
        scrim: at(16),
        'shadow-composer': `0 0 0 1px ${at(15)}, 0 2px 5px ${at(3.5)}, 0 8px 24px ${at(5)}`,
        'shadow-float': `0 2px 6px ${at(6)}, 0 12px 36px ${at(12)}`,
        'shadow-strip': `0 0 0 1px ${at(6)}, 0 2px 6px ${at(8)}`,
      }
    : {
        'shadow-composer': `0 0 0 1px ${at(17)}, 0 4px 16px ${black(14)}`,
        'shadow-float': `0 2px 6px ${black(22)}, 0 12px 36px ${black(36)}`,
        'shadow-strip': `0 0 0 1px ${at(16)}, 0 2px 6px ${black(30)}`,
      };
}
