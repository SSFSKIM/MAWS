// P2-E1 (M2): the card's thread helpers (P2-E1 document, D6). Where the thread's own rows begin (the last prompt framed
// as this thread's anchored comment); and what the needs-you strip says, first source first.
import { describe, expect, it } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import type { AttentionKind } from '@shared/graph/enums';
import type { Lineage } from '@shared/graph/session';
import { item, T0 } from '../../../../../test/support/builders';
import type { Row } from '../../transcript/model/rows';
import { needsYouOf, threadStartOf } from './thread';

const CHILD = 'c1111111-1111-4111-8111-111111111111';
const ANCHOR: Anchor = { kind: 'artifact-element', locator: '#hero', label: 'Dashboard v1 › h1#hero “Sales overview”', pageUrl: 'maws://deliverable/x/y/1' };
const lineage = (over: Partial<Lineage> = {}): Lineage => ({ kind: 'side-thread', parentAppSessionId: 'a1111111-1111-4111-8111-111111111111' as never, parentEngineSessionId: null, anchor: ANCHOR, openedBy: 'comment', ...over });

let n = 0;
const user = (over: Partial<Extract<Row, { kind: 'user' }>> = {}): Row =>
  ({ id: `u${++n}`, turnId: null, at: T0, kind: 'user', messageUuid: null, text: 'text', attachments: [], placeholders: [], lines: 1, editable: true, steer: false, dropped: false, ...over }) as Row;
const answer = (): Row => ({ id: `a${++n}`, turnId: null, at: T0, kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: 'reply', live: false, phase: 'answer', model: null }) as Row;
const anchored = (anchor: Anchor = ANCHOR, destination: 'thread' | 'main' = 'thread') => user({ anchor, anchorFrame: { destination, screenshot: false } });
// UX wave U5a (M5): a message of several comments, framed for a thread (`commentsTo`) unless sent to the main conversation
const several = (first: Anchor, to: 'thread' | null = 'thread') =>
  user({ comments: [{ anchor: first, text: 'a' }, { anchor: { ...ANCHOR, locator: 'p.lead', label: 'Lead' }, text: 'b' }], editable: false, ...(to !== null && { commentsTo: to }) });

describe('threadStartOf', () => {
  const start = threadStartOf(lineage());

  it('a thread of a thread (its parent’s anchored prompt copied first, the same anchor) starts at the last one', () => {
    expect(start([user(), anchored(), answer(), anchored(), answer()], true)).toBe(3);
  });

  it('reads the anchor on kind, locator and label, and only a prompt framed for a thread', () => {
    const rows = [anchored({ ...ANCHOR, locator: 'p.lead' }), anchored({ ...ANCHOR, label: 'Other' }), anchored(ANCHOR, 'main'), anchored({ ...ANCHOR, screenshot: { path: '/s.png', width: 1, height: 1 } }), answer()];
    expect(start(rows, true)).toBe(3);
  });

  it('a thread opened from several comments starts at its prompt of several comments, by its first comment’s anchor (UX wave U5a, M5)', () => {
    expect(start([user(), answer(), several(ANCHOR), answer()], true)).toBe(2);
    expect(start([several(ANCHOR), answer(), several(ANCHOR), answer()], true)).toBe(2);
    expect(start([several({ ...ANCHOR, locator: 'p.lead' }), answer()], false)).toBeNull();
    expect(start([user({ comments: [{ anchor: { ...ANCHOR, label: 'Lead' }, text: 'a' }, { anchor: ANCHOR, text: 'b' }], commentsTo: 'thread' }), answer()], false)).toBeNull(); // only the first comment's anchor is the lineage's
  });

  // M5's review: only a message framed for a thread opens one, so a pass sent to the main conversation later, starting on
  // the same anchor, never moves the start past the thread's own opener.
  it('a main-sent pass of several comments on the same anchor, after the opener, leaves the start at the opener', () => {
    expect(start([user(), anchored(), answer(), several(ANCHOR, null), answer()], true)).toBe(1);
    expect(start([user(), several(ANCHOR), answer(), several(ANCHOR, null), answer()], true)).toBe(1);
    expect(start([several(ANCHOR, null), answer()], false)).toBeNull();
  });

  it('loaded with no match: everything, from 0 (hiding the thread is worse than showing too much)', () => {
    expect(start([user(), answer()], true)).toBe(0);
  });
});

describe('needsYouOf', () => {
  const none = { card: undefined, failed: false, holder: null, pending: [] };
  const at = (k: number) => new Date(Date.parse(T0) + k * 1000).toISOString();
  const waiting = (kind: string, k = 0) => item(CHILD, kind as AttentionKind, at(k));
  const trust = { kind: 'trust', trust: {} as never, message: null } as const;

  it('first match wins: a setup card, then a failed start, then a holder, then attention', () => {
    const all = { card: trust, failed: true, holder: { kind: 'terminal', pid: 42 } as const, pending: [waiting('permission')] };
    expect(needsYouOf(all)).toEqual({ kind: 'setup-card', text: 'Waiting for you to trust this folder', noun: null, tabOnly: false }); // a consent step: its words stand, no noun (P440)
    expect(needsYouOf({ ...all, card: undefined })).toEqual({ kind: 'setup-failed', text: 'Could not start', noun: null, tabOnly: false });
    expect(needsYouOf({ ...all, card: undefined, failed: false })).toEqual({ kind: 'held', text: 'Held by terminal · 42', noun: null, tabOnly: true });
    expect(needsYouOf({ ...all, card: undefined, failed: false, holder: null })).toEqual({ kind: 'attention', text: 'Waiting for your permission', noun: 'Permission', tabOnly: false });
  });

  it('P2-C’s async_input and essential_unread raise none (the card’s rows and Reply carry them), even beside another item', () => {
    expect(needsYouOf({ ...none, pending: [waiting('async_input')] })).toBeNull();
    expect(needsYouOf({ ...none, pending: [waiting('essential_unread')] })).toBeNull();
    expect(needsYouOf({ ...none, pending: [waiting('async_input', 0), waiting('permission', 1)] })?.text).toBe('Waiting for your permission');
  });
});
