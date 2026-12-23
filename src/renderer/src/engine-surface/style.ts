// A plugin's Box and Text props as CSS (R2; U1 of the mod client repair): the engine's vocabulary (its d.ts BoxProps and
// TextProps), laid out in the DOM in MAWS's UI font. A number of columns is `ch`; a number of rows is `lh` where it sizes
// or places a Box and half of one where it spaces, since a page's lines stand further apart than a terminal's; inside a
// `mono` Box both are whole cells. Colours are ./color.ts's. The step names, borders and type sizes are MAWS's own scale.
import type { CSSProperties } from 'react';
import type { Rgb } from '@artifacts/design-system/color';
import { faded, type Look, type Paint } from './color';
import type { StyleProps } from './tree';

/** What a node stands on, as the Boxes and Texts around it left it. */
export interface Paper {
  ground: Rgb | null; // the fill under it; null where no mod's fill is
  ink: Paint | null; // the colour of the Text around it
  mono: boolean; // on the monospaced cell
  wide: boolean; // in a Box that scrolls sideways: its lines keep their length
}
export const PAGE: Paper = { ground: null, ink: null, mono: false, wide: false };

export const STEPS = ['xs', 'sm', 'md', 'lg', 'xl'] as const;
type Step = (typeof STEPS)[number];
const SPACE: Record<Step, number> = { xs: 1, sm: 2, md: 3, lg: 4, xl: 6 }; // in --space
// A step in cells, inside a mono Box (the engine's own table, 2.1.337 cli.pretty.js:627212)
const CELLS: Record<Step, { across: number; down: number }> = { xs: { across: 1, down: 0 }, sm: { across: 1, down: 0 }, md: { across: 2, down: 1 }, lg: { across: 3, down: 1 }, xl: { across: 4, down: 2 } };

export const SIZES: Record<string, CSSProperties> = {
  caption: { fontSize: 'calc(var(--text-ui) - 2px)', lineHeight: 1.4 },
  footnote: { fontSize: 'var(--text-ui-sm)', lineHeight: 1.4 },
  body: { fontSize: 'var(--text-ui)', lineHeight: 1.43 },
  heading: { fontSize: 'calc(var(--text-ui) + 2px)', lineHeight: 1.4 },
  title: { fontSize: 'calc(var(--text-ui) + 6px)', lineHeight: 1.3 },
};
export const WEIGHTS: Record<string, number> = { regular: 400, medium: 500, semibold: 600, bold: 700 };
export const WRAPS = ['wrap', 'end', 'middle', 'truncate', 'truncate-start', 'truncate-middle', 'truncate-end', 'clip'] as const;
const DIRECTIONS = ['row', 'column', 'row-reverse', 'column-reverse'] as const;

// The terminal's border styles (cli-boxes', and the engine's `dashed` and `quote`); any other draws none, as there.
const HORIZONTAL_DOUBLE: CSSProperties = { borderStyle: 'double solid', borderWidth: '3px 1px' };
export const BORDERS: Record<string, CSSProperties> = {
  single: { borderStyle: 'solid', borderWidth: 1, borderRadius: 'var(--radius-sm)' },
  classic: { borderStyle: 'solid', borderWidth: 1 },
  arrow: { borderStyle: 'solid', borderWidth: 1 },
  round: { borderStyle: 'solid', borderWidth: 1, borderRadius: 'var(--radius)' },
  bold: { borderStyle: 'solid', borderWidth: 2, borderRadius: 'var(--radius-sm)' },
  double: { borderStyle: 'double', borderWidth: 3, borderRadius: 'var(--radius-sm)' },
  doubleSingle: HORIZONTAL_DOUBLE,
  singleDouble: { borderStyle: 'solid double', borderWidth: '1px 3px' },
  dashed: { borderStyle: 'dashed', borderWidth: 1, borderRadius: 'var(--radius-sm)' },
  quote: { borderStyle: 'solid', borderWidth: '0 0 0 2px' },
};
const borderOf = (p: StyleProps): CSSProperties | undefined => (typeof p.borderStyle === 'string' && Object.hasOwn(BORDERS, p.borderStyle) ? BORDERS[p.borderStyle] : undefined);

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined => (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : undefined);
export const cells = (value: unknown, unit: 'ch' | 'lh'): string | undefined => {
  if (num(value) !== undefined) return `${value as number}${unit}`;
  return typeof value === 'string' && /^\d+(\.\d+)?%$/.test(value) ? value : undefined;
};

type Axis = 'across' | 'down';
function space(value: unknown, axis: Axis, mono: boolean): string | undefined {
  const step = oneOf(value, STEPS);
  if (step !== undefined && !mono) return `calc(var(--space) * ${SPACE[step]})`;
  const count = step === undefined ? num(value) : CELLS[step][axis];
  if (count === undefined) return undefined;
  return axis === 'across' ? `${count}ch` : `${mono ? count : count / 2}lh`;
}

function sides(p: StyleProps, kind: 'margin' | 'padding', mono: boolean): CSSProperties {
  const side = (name: 'Top' | 'Bottom' | 'Left' | 'Right', axis: Axis) => space(p[`${kind}${name}`] ?? p[`${kind}${axis === 'across' ? 'X' : 'Y'}`] ?? p[kind], axis, mono);
  return { [`${kind}Top`]: side('Top', 'down'), [`${kind}Bottom`]: side('Bottom', 'down'), [`${kind}Left`]: side('Left', 'across'), [`${kind}Right`]: side('Right', 'across') };
}

/** What a Box's children stand on. */
export function paperIn(p: StyleProps, paper: Paper, look: Look): Paper {
  const fill = look.paint(p.backgroundColor, 'fill')?.rgb;
  const mono = paper.mono || p.mono === true;
  const wide = p.overflowX === 'scroll' || (paper.wide && p.width === undefined);
  if (!fill && mono === paper.mono && wide === paper.wide) return paper;
  return { ...paper, mono, wide, ground: fill ? over(fill, paper, look) : paper.ground };
}
const over = (fill: Rgb, paper: Paper, look: Look): Rgb | null => {
  if (fill.alpha === 1) return fill;
  const under = paper.ground ?? look.token('bg');
  return under && { r: fill.r * fill.alpha + under.r * (1 - fill.alpha), g: fill.g * fill.alpha + under.g * (1 - fill.alpha), b: fill.b * fill.alpha + under.b * (1 - fill.alpha), alpha: 1 };
};

const MONO: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 'var(--text-code)', lineHeight: 'round(1.2em, 1px)', letterSpacing: 'normal', fontVariantLigatures: 'none', direction: 'ltr' };

/** A Box as CSS. `holds` says whether a child of it is placed against it. */
export function boxStyle(p: StyleProps, paper: Paper, look: Look, holds = false): CSSProperties {
  const inside = paperIn(p, paper, look);
  const { mono } = inside;
  const fill = look.paint(p.backgroundColor, 'fill');
  const absolute = p.position === 'absolute';
  const scrolls = p.overflowX === 'scroll';
  const style: CSSProperties = {
    display: p.display === 'none' ? 'none' : 'flex',
    boxSizing: 'border-box',
    flexDirection: oneOf(p.flexDirection, DIRECTIONS) ?? 'row',
    flexGrow: num(p.flexGrow),
    flexShrink: num(p.flexShrink) ?? 1,
    flexWrap: oneOf(p.flexWrap, ['nowrap', 'wrap', 'wrap-reverse'] as const),
    alignItems: oneOf(p.alignItems, ['flex-start', 'center', 'flex-end', 'stretch'] as const),
    alignSelf: oneOf(p.alignSelf, ['flex-start', 'center', 'flex-end', 'auto'] as const),
    justifyContent: oneOf(p.justifyContent, ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'] as const),
    rowGap: space(p.rowGap ?? p.gap, 'down', mono),
    columnGap: space(p.columnGap ?? p.gap, 'across', mono),
    width: cells(p.width, 'ch'),
    height: cells(p.height, 'lh'),
    minWidth: cells(p.minWidth, 'ch') ?? (paper.wide && p.width === undefined ? 'max-content' : 0),
    minHeight: cells(p.minHeight, 'lh'),
    backgroundColor: fill?.css,
    color: fill?.rgb ? (look.on(undefined, inside.ground) ?? 'var(--fg)') : undefined,
    ...sides(p, 'margin', mono),
    ...sides(p, 'padding', mono),
  };
  if (p.mono === true && !paper.mono) Object.assign(style, MONO);
  if (p.overflow === 'hidden') style.overflow = 'hidden';
  if (scrolls) Object.assign(style, { overflowX: 'auto', overflowY: 'hidden', maxWidth: '100%' });
  if (paper.wide && p.width !== undefined) style.flexShrink = 0;
  if (absolute) {
    Object.assign(style, { position: 'absolute', top: cells(num(p.top), 'lh'), left: cells(num(p.left), 'ch'), right: cells(num(p.right), 'ch'), bottom: cells(num(p.bottom), 'lh') });
    // beside the message box (U4), whose place says how far its line above everything stacked on it is
    if (p.anchor === 'above') style.bottom = `calc(${num(p.bottom) ?? 0}lh + var(--surface-above, 100%))`;
  } else if (holds) style.position = 'relative';
  const blur = num(p.blur);
  if (blur !== undefined && blur > 0) style.filter = `var(--surface-blur, blur(${Math.min(blur, 4)}ch))`; // surface.css: sharp where the person asked for less
  const border = borderOf(p);
  if (border) {
    const line = look.paint(p.borderColor, 'line') ?? { css: 'var(--border-strong)', rgb: null };
    Object.assign(style, border, { borderColor: p.borderDimColor === true ? faded(line, 0.6).css : line.css });
    // a frame drawn with no padding of its own gets a page's, not a terminal cell's none
    style.paddingTop ??= 'calc(var(--space) * 2)';
    style.paddingBottom ??= 'calc(var(--space) * 2)';
    style.paddingLeft ??= 'calc(var(--space) * 3)';
    style.paddingRight ??= 'calc(var(--space) * 3)';
  }
  return style;
}

// The least contrast of a colour the mod chose itself: its own choice stands, as in Claude Desktop, until it can hardly be
// read. An ink MAWS chooses reads at the full 4.5.
const GIVEN = 3;

/** The colours a Text's own props name, before they are fitted to its ground. */
const inkOf = (p: StyleProps, paper: Paper, look: Look): Paint | undefined => look.paint(p.color, 'ink') ?? paper.ink ?? undefined;

/** What a Text's children stand on. */
export function paperUnder(p: StyleProps, paper: Paper, look: Look): Paper {
  const ink = look.paint(p.color, 'ink');
  const fill = p.inverse === true ? (inkOf(p, paper, look)?.rgb ?? look.token('fg')) : look.paint(p.backgroundColor, 'fill')?.rgb;
  if (!ink && !fill) return paper;
  return { ...paper, ink: p.inverse === true ? null : (ink ?? paper.ink), ground: fill ? over(fill, paper, look) : paper.ground };
}

/** A Text as CSS; `nested` in another one it is a run of its line, with no layout of its own. */
export function textStyle(p: StyleProps, paper: Paper, look: Look, nested = false): CSSProperties {
  const lines = [p.underline === true && 'underline', p.strikethrough === true && 'line-through'].filter(Boolean).join(' ');
  const ink = inkOf(p, paper, look);
  const fill = look.paint(p.backgroundColor, 'fill');
  const dim = p.dimColor === true;
  const { ground } = paperUnder(p, paper, look);
  const style: CSSProperties = {};
  if (p.inverse === true) {
    const paint = fill ?? { css: 'var(--bg)', rgb: look.token('bg') };
    style.backgroundColor = ink?.css ?? 'var(--fg)';
    style.color = look.on(paint, ground, fill ? GIVEN : undefined) ?? paint.css;
    if (dim) style.opacity = 0.7;
  } else {
    style.backgroundColor = fill?.css;
    if (dim) style.color = look.on(ink ? faded(ink, 0.65) : { css: 'var(--fg-muted)', rgb: look.token('fg-muted') }, ground ?? look.token('bg'), 3);
    else if (look.paint(p.color, 'ink')) style.color = look.on(ink, ground ?? look.token('bg'), GIVEN);
    else if (fill?.rgb) style.color = look.on(ink, ground, ink ? GIVEN : undefined) ?? 'var(--fg)';
  }
  const weight = oneOf(p.weight, Object.keys(WEIGHTS)) ?? (p.bold === true ? 'semibold' : undefined);
  if (weight !== undefined) style.fontWeight = WEIGHTS[weight];
  if (p.italic === true) style.fontStyle = 'italic';
  if (lines !== '') style.textDecoration = lines;
  if (typeof p.size === 'string' && Object.hasOwn(SIZES, p.size)) Object.assign(style, SIZES[p.size]);
  if (p.mono === true) style.fontFamily = 'var(--font-mono)';
  if (p.tabular === true) style.fontVariantNumeric = 'tabular-nums';
  if (nested) return style;

  style.minWidth = 0;
  if (paper.wide) return { ...style, whiteSpace: 'pre', minWidth: 'max-content' };
  const wrap = oneOf(p.wrap, WRAPS) ?? 'wrap';
  if (wrap !== 'wrap') {
    // a page cuts at the end whichever end was asked, as the engine tells a mod every surface but the terminal does
    return { ...style, display: 'inline-block', maxWidth: '100%', overflow: 'hidden', whiteSpace: 'pre', textOverflow: wrap === 'clip' ? undefined : 'ellipsis' };
  }
  Object.assign(style, { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' });
  const most = num(p.maxLines);
  if (most !== undefined && Number.isInteger(most) && most >= 1) Object.assign(style, { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: most, overflow: 'hidden' });
  return style;
}

/** A node's props while it is hovered: its hover's over its own, where a hovered `bold` outranks the weight at rest. */
export function hovered(props: StyleProps, hover: StyleProps | undefined): StyleProps {
  if (hover === undefined) return props;
  const { weight, ...rest } = props;
  return { ...(hover.bold === undefined && weight !== undefined ? props : rest), ...hover };
}
