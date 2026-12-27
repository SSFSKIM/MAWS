// The touch rule for the transcript's rows (the word cut, "What the cut builds"; board 842): a part a row shows on
// pointing is hidden at rest, drawn on the pointed row and on keyboard focus within it (it stays in the Tab order), and
// always where nothing can point (a phone's desk). happy-dom matches no media query, so the stylesheet is read: whatever
// a rule hides at rest, a `(hover: none)` rule draws, unless it is named an exception for its reason.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stylesheetRules, type CssRule } from '../../test-support/app-css';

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

// Parts hidden at rest that stay hidden where nothing can point, each for its reason.
const EXCEPTIONS = new Map([
  ['.transcript-cell-line > .transcript-chevron', 'a call’s line is itself the control; a closed lone line draws its chevron by a touch rule of its own'],
  ['.transcript-mermaid:not([data-drawn]) > .transcript-mermaid-diagram', 'a diagram is hidden only until Mermaid has drawn it, not until it is pointed at'],
  ['.transcript-shell-room', 'it only keeps the room the finished card’s controls will take while a large result loads; there is nothing whole to copy yet'],
  // UX wave U3b, landing 2 (M10): the find bar's count is sized for its widest value by two words never drawn
  ['.transcript-find-count::before', 'it only sizes the find count’s slot for its widest value, so the field keeps one width; it is never drawn'],
  ['.transcript-find-count::after', 'it only sizes the find count’s slot for “Searching…”, so the field keeps one width; it is never drawn'],
]);

describe('a part hidden at rest', () => {
  it('is drawn at rest where nothing can point: a touch rule undoes everything that hides it', () => {
    const left = hidden
      .filter((part) => !EXCEPTIONS.has(part.selector))
      .flatMap(({ selector, hides: hiding }) => hiding.filter(([property]) => touch(selector).get(property) === undefined || hides(property, touch(selector).get(property)!)).map(([property, value]) => `${selector} { ${property}: ${value} }`));
    expect(left).toEqual([]);
  });
});

// The facts a tip shows on pointing (the touch rule, Decision Log) are drawn at rest where nothing points by the shared
// part, ui/touch-fact.tsx, whose stylesheet rule ui/touch-fact.test.tsx reads.
