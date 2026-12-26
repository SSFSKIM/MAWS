// A mod's colours as MAWS draws them (U1 of the mod client repair). A theme name follows MAWS's semantic tokens, so it
// follows light and dark and the looks a mod sets (U6); an ANSI name the token of its meaning; a raw colour (hex, rgb,
// hsl, ansi256) is the mod's own. Ink is kept readable against what it stands on, which is why a colour here carries its
// value beside its CSS: the tokens' values are read once per theme, and an ink is worked out once per colour and ground.
import { useSyncExternalStore } from 'react';
import { useOwnLook } from '../ui/own-look';
import { colorFromHex, contrastRatio, flatten, rgbToHex, toSrgb, type Rgb } from '@artifacts/design-system/color';

export interface Paint {
  css: string;
  rgb: Rgb | null; // null where the token has no value to read
}
export type Role = 'ink' | 'fill' | 'line';

// A token, or a token at a share of itself.
type Tone = string | readonly [token: string, share: number];
type Meaning = Tone | { ink: Tone; fill: Tone };

// The engine's theme keys: the 23 it publishes (`ThemeKey`), then the ones its own palette holds beside them
// (2.1.337 cli.pretty.js:691595). A shimmer is its colour.
const DIFF = (ink: string, share: number): Meaning => ({ ink, fill: [ink, share] });
export const THEME: Readonly<Record<string, Meaning>> = {
  text: 'fg', inverseText: 'bg', inactive: 'fg-muted', subtle: 'fg-faint',
  suggestion: 'info', remember: 'info', permission: 'info', ide: 'info',
  success: 'success', error: 'danger', warning: 'warning', claude: 'accent',
  merged: 'author-7', autoAccept: 'author-7', planMode: 'author-5',
  promptBorder: 'border-strong', bashBorder: 'author-8',
  diffAdded: DIFF('success', 0.24), diffRemoved: DIFF('danger', 0.22),
  diffAddedDimmed: DIFF('success', 0.12), diffRemovedDimmed: DIFF('danger', 0.11),
  diffAddedWord: DIFF('success', 0.4), diffRemovedWord: DIFF('danger', 0.36),

  background: 'accent-soft', skill: 'author-7', effortUltra: 'author-7', fastMode: 'accent',
  userMessageBackground: 'bg-active', userMessageBackgroundHover: 'bg-hover', composerSidebarBackground: 'rail',
  bashMessageBackgroundColor: 'bg-hover', memoryBackgroundColor: 'bg-hover', selectionBg: 'term-selection', clawd_background: 'bg',
  rate_limit_fill: 'info', rate_limit_empty: 'bg-active', briefLabelYou: 'info', briefLabelClaude: 'accent', clawd_body: 'accent',
  claudeBlue_FOR_SYSTEM_SPINNER: 'compaction', professionalBlue: 'author-6', chromeYellow: 'author-2',
  red_FOR_SUBAGENTS_ONLY: 'author-1', orange_FOR_SUBAGENTS_ONLY: 'accent', yellow_FOR_SUBAGENTS_ONLY: 'author-2', green_FOR_SUBAGENTS_ONLY: 'author-4',
  cyan_FOR_SUBAGENTS_ONLY: 'author-5', blue_FOR_SUBAGENTS_ONLY: 'author-6', purple_FOR_SUBAGENTS_ONLY: 'author-7', pink_FOR_SUBAGENTS_ONLY: 'author-8',
  rainbow_red: 'author-1', rainbow_orange: 'accent', rainbow_yellow: 'author-2', rainbow_green: 'author-4', rainbow_blue: 'author-6', rainbow_indigo: 'author-7', rainbow_violet: 'author-8',
};
// The terminal's names by what they mean on a page, not by the terminal's own swatches: a bright one is its colour.
const ANSI: Readonly<Record<string, Meaning>> = {
  black: { ink: 'fg', fill: 'term-ansi-black' }, white: 'fg', gray: 'fg-muted', grey: 'fg-muted', blackbright: 'fg-muted',
  red: 'danger', green: 'success', yellow: 'warning', blue: 'info', magenta: 'author-8', cyan: 'author-5',
};
const ANSI_ORDER = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const;

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);
const themeOf = (name: string): Meaning | undefined => own(THEME, name) ?? own(THEME, name.replace(/_?shimmer(?=_|$)/i, ''));
const ansiOf = (name: string): Meaning | undefined => own(ANSI, name) ?? own(ANSI, name.replace(/bright$/, ''));

/** Whether MAWS has a colour for a name a mod wrote. */
export const isColor = (name: string): boolean => NAMES.paint(name, 'ink') !== undefined;

const KEPT = 4_000; // a live drawing may make a new colour each frame
function keep<T>(cache: Map<string, T>, key: string, value: T): T {
  if (cache.size >= KEPT) cache.clear();
  cache.set(key, value);
  return value;
}

/** One theme's token values, and the inks worked out over them. */
export class Look {
  private readonly tokens = new Map<string, Rgb | null>();
  private readonly paints = new Map<string, Paint | null>();
  private readonly inks = new Map<string, string>();
  constructor(private readonly read: (token: string) => string) {}

  token(name: string): Rgb | null {
    let value = this.tokens.get(name);
    if (value === undefined) this.tokens.set(name, (value = rgbOf(this.read(`--${name}`).trim())));
    return value;
  }

  /** The colour a mod named, for a use of it; undefined for a name MAWS does not know, which draws as if unset. */
  paint(name: unknown, role: Role): Paint | undefined {
    if (typeof name !== 'string') return undefined;
    const key = `${role} ${name}`;
    let paint = this.paints.get(key);
    if (paint === undefined) paint = keep(this.paints, key, this.painted(name.replace(/^ansi:/, ''), role));
    return paint ?? undefined;
  }

  private painted(name: string, role: Role): Paint | null {
    if (role === 'fill' && /^white(bright)?$/i.test(name)) return raw({ r: 1, g: 1, b: 1, alpha: 1 }); // a white ground is white in the dark too
    const meaning = themeOf(name) ?? ansiOf(name.toLowerCase());
    if (meaning !== undefined) return this.toned(typeof meaning === 'string' || Array.isArray(meaning) ? (meaning as Tone) : (meaning as { ink: Tone; fill: Tone })[role === 'fill' ? 'fill' : 'ink']);
    if (name === 'transparent') return { css: 'transparent', rgb: null };
    const indexed = /^ansi256\((\d{1,3})\)$/.exec(name);
    if (indexed) {
      const index = Number(indexed[1]);
      if (index < 16) return this.painted(ANSI_ORDER[index % 8] === 'black' && index > 7 ? 'gray' : ANSI_ORDER[index % 8]!, role);
      return index > 255 ? null : raw(palette(index));
    }
    const rgb = rgbOf(name);
    return rgb && raw(rgb);
  }

  private toned(tone: Tone): Paint {
    const [token, share] = typeof tone === 'string' ? [tone, 1] : tone;
    const rgb = this.token(token);
    return faded({ css: `var(--${token})`, rgb }, share);
  }

  /** `ink` (the page's own when undefined) as it reads on `ground` at a contrast of at least `floor`; undefined leaves
   *  the page's ink. The person's text is kept as the mod set it wherever it can be read. */
  on(ink: Paint | undefined, ground: Rgb | null, floor = 4.5): string | undefined {
    const rgb = ink ? ink.rgb : this.token('fg');
    if (ground === null || rgb === null) return ink?.css;
    const key = `${ink?.css ?? ''}|${rgbToHex(ground)}|${floor}`;
    let css = this.inks.get(key);
    if (css === undefined) css = keep(this.inks, key, contrastRatio(rgb, ground) >= floor ? (ink?.css ?? '') : ink ? shaded(rgb, ground, floor) : this.plain(ground));
    return css === '' ? undefined : css;
  }

  // The page's ink or its paper, whichever reads on a ground the mod gave
  private plain(ground: Rgb): string {
    const paper = this.token('bg');
    const fg = this.token('fg')!;
    if (paper && contrastRatio(paper, ground) > contrastRatio(fg, ground)) return contrastRatio(paper, ground) >= 4.5 ? 'var(--bg)' : shaded(paper, ground, 4.5);
    return shaded(fg, ground, 4.5);
  }
}

const NAMES = new Look(() => ''); // no theme's: it answers for names alone

/** A colour at a share of itself. */
export const faded = (paint: Paint, share: number): Paint =>
  share === 1 ? paint : { css: `color-mix(in srgb, ${paint.css} ${Math.round(share * 100)}%, transparent)`, rgb: paint.rgb && { ...paint.rgb, alpha: paint.rgb.alpha * share } };

const raw = (rgb: Rgb): Paint => ({ css: rgbToHex(rgb, true), rgb });
const mix = (a: number, b: number, share: number) => a + (b - a) * share;

// The nearest shade of a colour, toward black or white, that reads on its ground: one of the two always does at 4.5.
function shaded(rgb: Rgb, ground: Rgb, floor: number): string {
  const from = flatten(rgb, ground);
  const black = contrastRatio({ r: 0, g: 0, b: 0, alpha: 1 }, ground) >= contrastRatio({ r: 1, g: 1, b: 1, alpha: 1 }, ground);
  const at = (share: number): Rgb => ({ r: mix(from.r, black ? 0 : 1, share), g: mix(from.g, black ? 0 : 1, share), b: mix(from.b, black ? 0 : 1, share), alpha: 1 });
  let [low, high] = [0, 1];
  for (let step = 0; step < 8; step += 1) {
    const middle = (low + high) / 2;
    if (contrastRatio(at(middle), ground) >= floor) high = middle;
    else low = middle;
  }
  return rgbToHex(at(high));
}

// xterm's palette past its sixteen names: a 6 by 6 by 6 cube, then a ramp of greys
function palette(index: number): Rgb {
  if (index >= 232) {
    const grey = (8 + (index - 232) * 10) / 255;
    return { r: grey, g: grey, b: grey, alpha: 1 };
  }
  const step = (n: number) => (n === 0 ? 0 : 55 + n * 40) / 255;
  const cube = index - 16;
  return { r: step(Math.floor(cube / 36)), g: step(Math.floor(cube / 6) % 6), b: step(cube % 6), alpha: 1 };
}

const FUNCTION = /^(rgba?|hsla?|oklch)\(\s*([\d.]+%?)(?:deg)?[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i;
/** A colour written in CSS as MAWS's tokens and a mod's raw colours write one; null for anything else. */
export function rgbOf(text: string): Rgb | null {
  const hex = colorFromHex(text);
  if (hex) return toSrgb(hex);
  const match = FUNCTION.exec(text);
  if (!match) return null;
  const read = (part: string, whole: number) => (part.endsWith('%') ? (Number(part.slice(0, -1)) / 100) * whole : Number(part));
  const [a, b, c] = [match[2]!, match[3]!, match[4]!];
  const alpha = match[5] === undefined ? 1 : Math.min(1, read(match[5], 1));
  const space = match[1]!.toLowerCase();
  if ([a, b, c].some((part) => Number.isNaN(Number.parseFloat(part))) || Number.isNaN(alpha)) return null;
  if (space.startsWith('rgb')) {
    const [r, g, blue] = [a, b, c].map((part) => Math.min(1, read(part, 255) / 255));
    return { r: r!, g: g!, b: blue!, alpha };
  }
  if (space.startsWith('hsl')) return { ...toSrgb({ colorSpace: 'hsl', components: [Number.parseFloat(a), Number.parseFloat(b), Number.parseFloat(c)] }), alpha };
  return { ...toSrgb({ colorSpace: 'oklch', components: [read(a, 1), read(b, 0.4), Number.parseFloat(c)] }), alpha };
}

// The document's look, read again when its theme moves (C1's signal is `data-theme` on <html>; a class or a style there
// moves tokens too): one reading for every drawing of the window.
let look: Look | null = null;
let ownLook: Look | null = null; // MAWS's own colours, in a part that keeps them under a mod's look (U6): a question's card
let ownPart: HTMLElement | null = null;
let observer: MutationObserver | null = null;
const listeners = new Set<() => void>();
const current = (): Look => (look ??= new Look((token) => getComputedStyle(document.documentElement).getPropertyValue(token)));
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (observer === null) {
    observer = new MutationObserver(() => {
      look = ownLook = null;
      for (const each of listeners) each();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    observer?.disconnect();
    observer = null;
    look = ownLook = null;
  };
}
const currentOwn = (): Look =>
  (ownLook ??= new Look((token) => {
    ownPart ??= Object.assign(document.createElement('span'), { hidden: true });
    ownPart.dataset.ownLook = '';
    if (!ownPart.isConnected) document.body.append(ownPart);
    return getComputedStyle(ownPart).getPropertyValue(token);
  }));
export function useLook(): Look {
  const own = 'data-own-look' in useOwnLook();
  return useSyncExternalStore(subscribe, own ? currentOwn : current);
}
