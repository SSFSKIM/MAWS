// A look's `style` (mod client repair, U6; the engine's `ThemeStyle`): how the conversation's own rows are drawn, as one
// stylesheet over the transcript. The words stay the transcript's text. Every value is a number in its range or a colour
// this file wrote, so nothing of the mod's own text reaches the sheet but path data that is only path data.
//
// A rule whose words would be under 3 to 1 on what lies behind them keeps its shape and its type and gives up its
// colours, as Desktop does. A row that holds a request of the person's, and a code block, are left as they are.
import { faded, flatten, inkOn, contrastRatio, readColour, written, type Rgb } from './ink';
import { LEAST, namedColour } from './colours';
import { gradientOf, svgUrl, vectorOf } from './scene';
import type { Worn } from './worn';

type Rule = Record<string, unknown>;
const isRecord = (value: unknown): value is Rule => typeof value === 'object' && value !== null && !Array.isArray(value);
const within = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most;
const BLACK: Rgb = { r: 0, g: 0, b: 0, alpha: 1 };
const WHITE: Rgb = { r: 1, g: 1, b: 1, alpha: 1 };

const FONTS: Record<string, string> = { sans: 'var(--font-ui)', serif: 'ui-serif, "New York", Georgia, serif', mono: 'var(--font-mono)', code: 'var(--font-mono)', cursive: '"Bradley Hand", "Snell Roundhand", cursive' };
const MESSAGES = '.transcript-row:is([data-kind="user"],[data-kind="assistant_text"])';
const HEADINGS = '.transcript-prose :is(h1,h2,h3,h4,h5,h6)';
const WEIGHTS: Record<string, number> = { regular: 400, medium: 500, semibold: 600, bold: 700 };

function fontOf(rule: Rule): string | null {
  const named: unknown = Array.isArray(rule.fontFamily) ? rule.fontFamily[0] : undefined;
  return typeof named === 'string' && Object.hasOwn(FONTS, named) ? FONTS[named]! : null;
}
function typeOf(rule: Rule): string[] {
  const font = fontOf(rule);
  const size = within(rule.fontSize, 11, 28) ? rule.fontSize : null;
  return [
    ...(font ? [`font-family:${font}`] : []),
    ...(size ? [`font-size:${size}px`, `--text-prose:${size}px`] : []), // the heading and the long message's fold are sized by the token
    ...(typeof rule.fontWeight === 'string' && Object.hasOwn(WEIGHTS, rule.fontWeight) ? [`font-weight:${WEIGHTS[rule.fontWeight]}`] : []),
    ...(typeof rule.italic === 'boolean' ? [`font-style:${rule.italic ? 'italic' : 'normal'}`] : []),
    ...(within(rule.letterSpacing, -1, 4) ? [`letter-spacing:${rule.letterSpacing}px`] : []),
    ...(within(rule.lineHeight, 12, 48) ? [`line-height:${rule.lineHeight}px`, ...(size ? [`--lh-prose:${Math.round((rule.lineHeight / size) * 1000) / 1000}`] : [])] : []),
  ];
}

function shapeOf(rule: Rule): string[] {
  const corners = Array.isArray(rule.radius) ? rule.radius : [rule.radius];
  const out = corners.length > 0 && corners.every((corner) => within(corner, 0, 64)) ? [`border-radius:${corners.map((corner) => `${corner}px`).join(' ')}`] : [];
  const pad = (side: string, axis: string) => [rule[`padding${side}`], rule[`padding${axis}`], rule.padding].find((value) => within(value, 0, 48));
  for (const [side, axis] of [['Top', 'Y'], ['Right', 'X'], ['Bottom', 'Y'], ['Left', 'X']] as const) {
    const value = pad(side, axis);
    if (value !== undefined) out.push(`padding-${side.toLowerCase()}:${value as number}px`);
  }
  return out;
}

export function styleSheetOf(worn: Worn): string {
  const { look, all, messages, refused } = worn;
  if (refused) return '';
  const style = isRecord(look.style) ? look.style : {};
  const named = (text: unknown) => namedColour(text, all, messages);
  const page = readColour(all.bg ?? '') ?? WHITE;
  const fg = readColour(all.fg ?? '') ?? BLACK;
  // Over a scene, the page's veil at its thinnest with anything at all behind it
  const scenic = look.scene !== undefined || look.ground !== undefined;
  const behind = scenic ? [BLACK, WHITE].map((under) => flatten({ ...page, alpha: 0.6 }, under)) : [page];
  const text = isRecord(style.Text) ? style.Text : {};

  /** The colours of a box and its words, where the words read on it, and nothing otherwise; `on`, what the words then lie on (`plain`: the box's own). */
  const coloursOf = (rule: Rule, wordsOwn: unknown, plain: Rgb | null = null): { css: string[]; on: readonly Rgb[] } => {
    const ground = named(rule.backgroundColor);
    const fill = isRecord(rule.fill) ? rule.fill : {};
    const gradient = gradientOf(fill.gradient, named);
    const vector = gradient ? null : vectorOf(fill.vector, named);
    const slice = vector && isRecord(fill.vector) ? sliceOf(fill.vector.slice) : null;
    const under = ground ? behind.map((lower) => flatten(ground, lower)) : behind;
    const on = [...under, ...(gradient ?? vector)?.colours.flatMap((colour) => under.map((lower) => flatten(colour, lower))) ?? []];
    const said = named(rule.color) ?? named(wordsOwn);
    const ink = said ?? (ground && ground.alpha > 0.5 && readColour(String(rule.backgroundColor)) ? inkOn(flatten(ground, page)) : null);
    const reads = (grounds: readonly Rgb[]) => grounds.every((colour) => contrastRatio(ink ?? fg, colour) >= LEAST);
    // a drawing cut in nine may have its own colour laid under the words alone; any other box's words lie on all of it
    if (!reads(on) && !(slice && ground && reads(under))) return { css: [], on: plain ? behind.map((lower) => flatten(plain, lower)) : behind };
    const edge = named(rule.borderColor);
    const width = within(rule.borderWidth, 0, 8) ? rule.borderWidth : edge ? 1 : null;
    const out: string[] = [];
    if (ink) {
      out.push(`color:${written(ink)}`, `--fg:${written(ink)}`, `--fg-muted:${written(faded(ink, 0.82))}`, `--accent:${written(ink)}`, `--bg-hover:${written(faded(ink, 0.08))}`);
    }
    if (slice && vector) {
      const scale = vector.layout.backgroundRepeat === 'repeat' ? 'round' : 'stretch';
      out.push(`border-image:url("${svgUrl(vector.svg)}") ${slice.join(' ')} fill / ${slice.map((inset) => `${Math.min(48, inset)}px`).join(' ')} ${scale}`, 'border-style:solid', 'border-width:0', 'background:none');
      if (ground && !reads(on)) out.push(`background:${written(ground)} content-box`);
    } else {
      if (ground) out.push(`background-color:${written(ground)}`);
      const image = gradient ? gradient.css : vector ? `url("${svgUrl(vector.svg)}")` : null;
      const layout = (gradient ?? vector)?.layout;
      if (image && layout) out.push(`background-image:${image}`, `background-size:${layout.backgroundSize}`, `background-repeat:${layout.backgroundRepeat}`);
      if (edge && width) out.push(`border:${width}px solid ${written(edge)}`);
    }
    if (rule.shadow === 'none') out.push('box-shadow:none');
    else if (isRecord(rule.shadow)) {
      const { x = 0, y = 0, blur = 0, color } = rule.shadow;
      const shade = named(color);
      if (shade && within(x, -16, 16) && within(y, -16, 16) && within(blur, 0, 32)) out.push(slice ? `filter:drop-shadow(${x}px ${y}px ${blur / 2}px ${written(shade)})` : `box-shadow:${x}px ${y}px ${blur}px ${written(shade)}`);
    }
    const laid = slice && ground && !reads(on);
    return { css: out, on: ground || gradient || vector ? (laid ? under : on) : plain ? behind.map((lower) => flatten(plain, lower)) : on };
  };

  const heading = isRecord(style.Heading) ? style.Heading : null;
  const headingInk = named(heading?.color);
  const sheet: string[] = [];
  const add = (selector: string, declarations: readonly string[]) => declarations.length > 0 && sheet.push(`${selector}{${declarations.join(';')}}`);
  const message = (kind: 'user' | 'assistant_text', part: string, value: unknown, plain: Rule) => {
    const rules = (Array.isArray(value) ? value : value === undefined ? [plain] : [value]).filter(isRecord).slice(0, 4);
    rules.forEach((rule, index) => {
      // each turn's messages take one rule of a list and keep it: a turn is named by a uuid, whose last digit chooses
      const ending = (of: number) => [...'0123456789abcdef'].filter((_, digit) => digit % rules.length === of).map((digit) => `[data-turn-id$="${digit}"]`);
      const which = rules.length === 1 ? '' : index > 0 ? `:is(${ending(index).join(',')})` : `:not(${rules.flatMap((_, other) => (other === 0 ? [] : ending(other))).join(',')})`;
      const row = `.transcript-row[data-kind="${kind}"]${which}`;
      const { css: box, on } = coloursOf(rule, text.color, kind === 'user' ? readColour(all['bg-user-message'] ?? '') : null);
      add(`${row} ${part}`, [...typeOf({ ...text, ...rule }), ...shapeOf(rule), ...box, ...(within(rule.rotate, -3, 3) ? [`rotate:${kind === 'user' ? rule.rotate : Math.max(-1, Math.min(1, rule.rotate))}deg`] : [])]);
      if (headingInk && on.every((ground) => contrastRatio(headingInk, ground) >= LEAST)) add(`${row} ${part} ${HEADINGS}`, [`color:${written(headingInk)}`]);
    });
  };
  message('user', '.transcript-user-bubble', style.UserMessage, messages['text-user-message'] ? { color: 'text-user-message', backgroundColor: 'bg-user-message' } : {});
  message('assistant_text', ':is(.transcript-answer,.transcript-commentary)', style.AssistantMessage, {
    ...(messages['text-assistant-message'] && { color: 'text-assistant-message' }),
    ...(messages['bg-assistant-message'] && { backgroundColor: 'bg-assistant-message', radius: 16, paddingX: 16, paddingY: 12 }),
  });
  if (heading) add(`${MESSAGES} ${HEADINGS}`, typeOf(heading));
  if (isRecord(style.ToolUse)) {
    const font = fontOf(style.ToolUse);
    add('.transcript-row:is([data-kind="cell"],[data-kind="group"]):not(:has([data-own-look]))>*', [...(font ? [`font-family:${font}`] : []), ...shapeOf(style.ToolUse), ...coloursOf(style.ToolUse, undefined).css]);
  }
  if (sheet.length === 0) return '';
  // Code keeps the look's own page and ink, whatever its message is painted
  const kept = ['fg', 'fg-muted', 'accent', 'bg-hover'].flatMap((token) => (all[token] ? [`--${token}:${all[token]}`] : []));
  add(`${MESSAGES} .transcript-prose [data-streamdown="code-block"]:not([data-own-look] *)`, [...kept, 'color:var(--fg)', 'letter-spacing:normal', 'font-style:normal', 'font-weight:400']);
  return `@media screen and (not (prefers-contrast: more)){:root[data-look]{${sheet.join('')}}}`;
}

function sliceOf(value: unknown): readonly number[] | null {
  const insets = Array.isArray(value) ? value : value === undefined ? [] : [value];
  return (insets.length === 1 || insets.length === 4) && insets.every((inset) => within(inset, 0, 256)) ? (insets as number[]) : null;
}
