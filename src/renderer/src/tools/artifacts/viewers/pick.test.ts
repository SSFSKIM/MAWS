// E2 (M6), moved by P3-L M5b: the picker's messages and the artifact-element anchor (Design §10), the builder now taking
// the page's title, the shown version's number and the page's `maws-artifact:` URL. Every field of a picked message is
// the page's, and the title the agent's: the anchor carries X10's fields alone and passes E3's `AnchorSchema` whatever
// they hold (no control characters, the label at most 200 characters, the locator at most 2,000).
import { describe, expect, it } from 'vitest';
import { AnchorSchema } from '@shared/anchor/anchor';
import { artifactUrl } from '@shared/artifacts/scheme';
import { pageElementAnchor, parseLocatedMessage, parsePickMessage, type PickedMessage } from './pick';

const URL = artifactUrl('00000000-0000-4000-8000-0000000000a1', 9, 'index.html');
const page = (title: string, version = 2) => ({ title, version, url: URL });
const picked = (over: Partial<PickedMessage> = {}): PickedMessage => ({
  type: 'maws:picked', selector: '#hero > h1:nth-of-type(1)', label: 'h1.title', text: 'Sales overview', rect: { x: 1, y: 2, width: 3, height: 4 }, ...over,
});

describe('parsePickMessage', () => {
  it('reads the two shapes the bridge script posts, and nothing else', () => {
    expect(parsePickMessage(picked())).toEqual(picked());
    expect(parsePickMessage({ type: 'maws:pick-cancelled' })).toEqual({ type: 'maws:pick-cancelled' });
    expect(parsePickMessage({ type: 'maws:pick', on: true })).toBeNull(); // the app's own message, echoed
    expect(parsePickMessage({ ...picked(), selector: 7 })).toBeNull();
    expect(parsePickMessage({ type: 'maws:picked', selector: 'p' })).toBeNull();
    expect(parsePickMessage('maws:picked')).toBeNull();
    expect(parsePickMessage(null)).toBeNull();
  });
});

// P2-E1 (M3): re-pin's answer (P2-E1 document, D8)
describe('locate', () => {
  it('refuses a malformed answer: a rect with a missing, non-numeric or non-finite field, no id or selector, another type', () => {
    const answer = (rect: unknown, over: object = {}) => parseLocatedMessage({ type: 'maws:located', id: 3, selector: '#hero', rect, ...over });
    expect(answer({ x: 1, y: 2, width: 3 })).toBeNull();
    expect(answer({ x: '1', y: 2, width: 3, height: 4 })).toBeNull();
    expect(answer({ x: Number.NaN, y: 2, width: 3, height: 4 })).toBeNull();
    expect(answer({ x: Number.POSITIVE_INFINITY, y: 2, width: 3, height: 4 })).toBeNull();
    expect(answer(undefined)).toBeNull();
    expect(answer(null, { selector: 7 })).toBeNull();
    expect(answer(null, { id: undefined })).toBeNull();
    expect(answer(null, { id: '3' })).toBeNull();
    expect(answer(null, { id: 1.5 })).toBeNull();
    expect(answer(null, { type: 'maws:locate' })).toBeNull();
    expect(parseLocatedMessage('maws:located')).toBeNull();
  });
});

describe('pageElementAnchor (X10 artifact-element)', () => {
  it('names the element on the shown version of the page: locator, label and the page’s URL, X10’s fields alone', () => {
    const anchor = pageElementAnchor(page('Dashboard'), picked());
    expect(anchor).toEqual({ kind: 'artifact-element', locator: '#hero > h1:nth-of-type(1)', label: 'Dashboard v2 › h1.title “Sales overview”', pageUrl: URL });
    expect(AnchorSchema.parse(anchor)).toEqual(anchor);
  });

  it('keeps the label to 200 characters even for a long title and a long id, the title shortened first so the element stays', () => {
    const anchor = pageElementAnchor(page('T'.repeat(200)), picked({ label: `div#${'i'.repeat(500)}`, text: 'y'.repeat(2_000) }));
    expect(anchor.label.length).toBeLessThanOrEqual(200);
    expect(anchor.label).toMatch(/^T+… v2 › div#i+… “y+…”$/);
    expect(AnchorSchema.safeParse(anchor).success).toBe(true);
  });

  it('makes every field one line: control characters in the title, the label, the text and the selector go', () => {
    const anchor = pageElementAnchor(page('Dash\nboard\u0007', 1), picked({ selector: 'body >\n p\u0000', label: 'p.a\tb', text: 'line one\r\nline\u001b two' }));
    expect(AnchorSchema.safeParse(anchor).success).toBe(true);
    expect(anchor.label).toBe('Dash board v1 › p.a b “line one line two”');
    expect(anchor.locator).toBe('body > p');
  });

  it('keeps the locator to 2,000 characters, and never splits a surrogate pair', () => {
    const anchor = pageElementAnchor(page('😀'.repeat(150), 1), picked({ selector: 'p'.repeat(5_000), text: `${'a'.repeat(38)}😀😀` }));
    expect(anchor.locator).toHaveLength(2_000);
    expect(AnchorSchema.safeParse(anchor).success).toBe(true);
    expect(anchor.label).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
