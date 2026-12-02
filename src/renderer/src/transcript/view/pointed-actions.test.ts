// The word cut ("What the cut builds"; T18, T75, T84, T101, T106): an action every row repeats is drawn on the pointed
// row and on keyboard focus within it, and always where nothing can point (a phone's desk). happy-dom matches no media
// query, so the stylesheet is read: each such action is hidden at rest and named again under `(hover: none)`.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stylesheetRules } from '../../test-support/app-css';

const css = readFileSync(resolve(__dirname, 'transcript.css'), 'utf8');
const noHover = [...css.matchAll(/@media \(hover: none\) \{([^}]*)\}/g)].map((match) => match[1]).join('\n');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({ selectors: selectors!, body: body! }));

const ACTIONS = [
  '.transcript-copy-glyph[data-on-hover]', // T18 (task 1)
  '.transcript-peer-reply[data-on-hover]', // T75
  '.transcript-listing-entry [data-on-hover]', // T84
  '.transcript-delivery-file [data-on-hover]', // T101
  '.transcript-browser-action [data-on-hover]', // T106
];

describe('actions drawn on the pointed row', () => {
  it.each(ACTIONS)('%s is hidden at rest and drawn always where nothing points', (selector) => {
    expect(rules.some((rule) => !rule.selectors.includes('@media') && rule.selectors.includes(selector) && /opacity: 0\b/.test(rule.body))).toBe(true);
    expect(noHover).toContain(selector);
  });
});

// Board 842: an answer's action row (Copy, Fork from here and the answer's time; UX wave U3b) is such an action too:
// hidden at rest, drawn while its row is pointed at or holds focus (its controls stay in the Tab order), and always where
// nothing can point, as a phone's desk gives neither. The time is a part of the row with no rule of its own.
describe('an answer’s action row', () => {
  const ROW = '.transcript-answer-actions';
  const { top, media } = stylesheetRules(resolve(__dirname, 'transcript.css'));
  const selectors = (rule: { selector: string }) => rule.selector.split(',').map((one) => one.trim());

  it('is hidden at rest where the pointer can point', () => {
    expect(top.find((rule) => rule.selector === ROW)?.body).toMatch(/(^|;)\s*opacity: 0;/);
  });
  it('is drawn while its row is pointed at or holds focus', () => {
    const shown = top.find((rule) => rule.body === 'opacity: 1;' && selectors(rule).includes(`.transcript-row:hover > ${ROW}`));
    expect(shown && selectors(shown)).toEqual([`.transcript-row:hover > ${ROW}`, `.transcript-row:focus-within > ${ROW}`]);
  });
  it('is drawn always where nothing can point', () => {
    expect(media).toContainEqual({ query: '@media (hover: none)', selector: ROW, body: 'opacity: 1;' });
  });
  it('hides nothing inside it on its own, the time included', () => {
    const inside = [...top, ...media].filter((rule) => selectors(rule).some((one) => one.startsWith(`${ROW} `)));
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
