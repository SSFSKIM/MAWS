// The touch rule for the transcript's rows (the word cut, "What the cut builds"; board 842): a part a row shows on
// pointing is hidden at rest, drawn on the pointed row and on keyboard focus within it (it stays in the Tab order), and
// always where nothing can point (a phone's desk). happy-dom matches no media query, so the stylesheet is read: whatever
// a rule hides at rest, a `(hover: none)` rule draws, unless it is named an exception for its reason.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stylesheetRules, type CssRule } from '../../test-support/app-css';

const css = readFileSync(resolve(__dirname, 'transcript.css'), 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({ selectors: selectors!, body: body! }));
const { top, media } = stylesheetRules(resolve(__dirname, 'transcript.css'));
const TOUCH = '@media (hover: none)';

/** A rule's selectors, split at the commas between them (not inside `:not(…)` or `[…]`), their whitespace collapsed. */
function selectorsOf(rule: CssRule): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rule.selector.length; i++) {
    const c = rule.selector[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(rule.selector.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(rule.selector.slice(start));
  return parts.map((part) => part.replace(/\s+/g, ' ').trim());
}
const declarationsOf = (rule: CssRule) => new Map(rule.body.split(';').filter((one) => one.includes(':')).map((one) => [one.slice(0, one.indexOf(':')).trim(), one.slice(one.indexOf(':') + 1).trim()] as const));

// What hides a part at rest: transparency, invisibility, or a box of no size that clips what it holds. A dim (0.55, 0.6)
// only mutes.
const ZERO = /^0(\.0+)?(px)?$/;
const SIZES = ['width', 'height', 'max-width', 'max-height'];
const hides = (property: string, value: string) =>
  (property === 'opacity' && ZERO.test(value)) || (property === 'visibility' && value === 'hidden') || (property === 'overflow' && value === 'hidden') || (SIZES.includes(property) && ZERO.test(value));
/** The declarations with which a rule hides what it names; none where it hides nothing. */
function hidingOf(rule: CssRule): [string, string][] {
  const declarations = [...declarationsOf(rule)];
  const clipped = declarations.some(([property, value]) => property === 'overflow' && value === 'hidden') && declarations.some(([property, value]) => SIZES.includes(property) && ZERO.test(value));
  return declarations.filter(([property, value]) => hides(property, value) && (clipped || (property !== 'overflow' && !SIZES.includes(property))));
}
/** What the touch rules (`(hover: none)`) declare for a selector, together. */
const touch = (selector: string) => new Map(media.filter((rule) => rule.query === TOUCH && selectorsOf(rule).includes(selector)).flatMap((rule) => [...declarationsOf(rule)]));

// Each part a rule hides at rest (outside the touch rule), with every declaration of that rule that hides it.
const hidden = [...top, ...media.filter((rule) => rule.query !== TOUCH)].flatMap((rule) => {
  const hiding = hidingOf(rule);
  return hiding.length === 0 ? [] : selectorsOf(rule).map((selector) => ({ selector, hides: hiding }));
});

// The parts drawn on pointing: each is hidden at rest where a pointer can point.
const POINTED = [
  '.transcript-copy-glyph[data-on-hover]', // the word cut, T18 (task 1)
  '.transcript-peer-reply[data-on-hover]', // T75
  '.transcript-listing-entry [data-on-hover]', // T84
  '.transcript-delivery-file [data-on-hover]', // T101
  '.transcript-browser-action [data-on-hover]', // T106
  '.transcript-answer-actions', // UX wave U3b: an answer's Copy, Fork from here and its time
  '.transcript-user-line-actions', // UX wave U3b: a prompt's time, Copy and Edit
  '.transcript-user-body > .transcript-user-actions', // W2: the desk's own chat bubble's time and Copy
  '.transcript-prose [data-streamdown="table-wrapper"] > div:first-child:not(:last-child)', // UX wave U3b: a table's copy control
  '.transcript-receipt-review', // a receipt's Review
];

// Parts hidden at rest that stay hidden where nothing can point, each for its reason.
const EXCEPTIONS = new Map([
  ['.transcript-run-line > .transcript-chevron', 'the run’s line is itself the control; its chevron only marks that a tap opens it'],
  ['.transcript-cell-line > .transcript-chevron', 'a call’s line is itself the control; a closed lone line draws its chevron by a touch rule of its own'],
  ['.transcript-mermaid:not([data-drawn]) > .transcript-mermaid-diagram', 'a diagram is hidden only until Mermaid has drawn it, not until it is pointed at'],
  // UX wave U3b, landing 2 (M10): the find bar's count is sized for its widest value by two words never drawn
  ['.transcript-find-count::before', 'it only sizes the find count’s slot for its widest value, so the field keeps one width; it is never drawn'],
  ['.transcript-find-count::after', 'it only sizes the find count’s slot for “Searching…”, so the field keeps one width; it is never drawn'],
]);

describe('a part hidden at rest', () => {
  it('is hidden at rest wherever a row draws it on pointing', () => {
    expect(hidden.map((part) => part.selector)).toEqual(expect.arrayContaining(POINTED));
  });
  it('is drawn at rest where nothing can point: a touch rule undoes everything that hides it', () => {
    const left = hidden
      .filter((part) => !EXCEPTIONS.has(part.selector))
      .flatMap(({ selector, hides: hiding }) => hiding.filter(([property]) => touch(selector).get(property) === undefined || hides(property, touch(selector).get(property)!)).map(([property, value]) => `${selector} { ${property}: ${value} }`));
    expect(left).toEqual([]);
  });
  it('stays hidden where nothing can point only when named an exception, for a reason it still meets', () => {
    expect([...EXCEPTIONS.keys()].filter((selector) => !hidden.some((part) => part.selector === selector))).toEqual([]);
  });
});

// Board 842 (review): the desk's chat bubble draws its time and Copy beside its foot, out of the flow, while a pointer
// shows them. Where nothing can point they stand in the flow on a line of their own under the bubble, at the bubble's side
// as its row aligns it (the owner's on the right, another human's on the left), so a narrow column never puts them past
// the pane's edge.
describe('the desk chat bubble’s time and Copy', () => {
  const ACTIONS = '.transcript-user-body > .transcript-user-actions';
  it('stand beside the bubble, out of the flow, where a pointer can point', () => {
    expect(top.filter((rule) => selectorsOf(rule).includes(ACTIONS)).map((rule) => declarationsOf(rule).get('position'))).toContain('absolute');
  });
  it('stand in the flow on a line under the bubble, at its side, where nothing can point', () => {
    expect(touch(ACTIONS).get('position')).toBe('static');
    expect(touch(ACTIONS).get('margin')).toBe('0');
    expect(touch('.transcript-user-body:has(> .transcript-user-actions)')).toEqual(
      new Map([
        ['display', 'flex'],
        ['flex-direction', 'column'],
        ['align-items', 'inherit'],
      ]),
    );
  });
});

// Board 842: an answer's action row (Copy, Fork from here and the answer's time; UX wave U3b) is drawn while its row is
// pointed at or holds focus. The time is a part of the row with no rule of its own.
describe('an answer’s action row', () => {
  const ROW = '.transcript-answer-actions';
  it('is drawn while its row is pointed at or holds focus', () => {
    const shown = top.find((rule) => rule.body === 'opacity: 1;' && selectorsOf(rule).includes(`.transcript-row:hover > ${ROW}`));
    expect(shown && selectorsOf(shown)).toEqual([`.transcript-row:hover > ${ROW}`, `.transcript-row:focus-within > ${ROW}`]);
  });
  it('hides nothing inside it on its own, the time included', () => {
    const inside = [...top, ...media].filter((rule) => selectorsOf(rule).some((one) => one.startsWith(`${ROW} `)));
    expect(inside.filter((rule) => /(^|;)\s*(opacity: 0|display: none|visibility: hidden)\b/.test(rule.body))).toEqual([]);
  });
});

// The facts a tip shows on pointing (the touch rule, Decision Log) are drawn at rest where nothing points by the shared
// part, ui/touch-fact.tsx, whose stylesheet rule ui/touch-fact.test.tsx reads.

// The word cut (T18, fix round 1): the output's copy glyph sits over the output's top right corner, opaque; the output
// keeps that column clear, so no line of it, the first one included, is drawn under the glyph.
describe('the output’s copy glyph', () => {
  const px = (selector: string, property: string) => {
    const rule = rules.find((candidate) => candidate.selectors.replace(/\/\*[\s\S]*?\*\//g, '').split(',').some((one) => one.trim() === selector) && new RegExp(`(^|;)\\s*${property}:`).test(candidate.body));
    const value = rule?.body.match(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`))?.[1].trim();
    return value === undefined ? NaN : Number(value.replace(/px$/, ''));
  };

  it('keeps a column of the output clear for it', () => {
    const glyph = px('.transcript-shell .transcript-copy-glyph', 'width') + px('.transcript-shell-output > .transcript-copy-glyph', 'right');
    expect(glyph).toBeGreaterThan(0);
    expect(px('.transcript-shell-output > .transcript-output', 'padding-right')).toBeGreaterThanOrEqual(glyph);
  });
});
