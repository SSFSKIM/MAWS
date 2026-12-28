// P2-E1 (M1): the comment card's store (P2-E1 document, D3): one card per window, the latest open winning; a card's
// target from its anchor; a card opened for a host instance is that host's, and one opened without (the re-dock) is
// claimed once, by the first host that accepts it, or closed when nobody has claimed it after CLAIM_DEADLINE_MS.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import type { AppSessionId } from '@shared/graph/ids';
import { deliverableUrl } from '@shared/maws/deliverable';
import { artifactUrl } from '@shared/artifacts/scheme'; // P3-L (M5b)
import { fileLineAnchor } from '../../tools/code/anchor/anchor';
import type { Intent } from '@shared/ipc/schema/intent';
import { applyIntent, forgetIntent, resetIntents } from '../../stores/intents';
import { CLAIM_DEADLINE_MS, claimCard, closeCard, dropSession, dropSubject, notePlace, openCard, passKey, placeNoteOf, registerCardHost, resetPlaceNotes, SENT_NOTE_MS, setCommentText, targetOf, useCommentCard } from './store';
import { pendingWords } from '../copy';

const PARENT = 'a1111111-1111-4111-8111-111111111111' as AppSessionId;
const RECORD = '00000000-0000-4000-8000-000000000001';
const ANCHOR: Anchor = { kind: 'artifact-element', locator: '#hero', label: 'Dashboard v2 › h1#hero', pageUrl: artifactUrl(RECORD, 14, 'index.html') };
const LEGACY: Anchor = { ...ANCHOR, pageUrl: deliverableUrl(PARENT, RECORD, 2) }; // stored before P3-L's cutover

const open = () => useCommentCard.getState().open;

beforeEach(() => useCommentCard.setState({ open: null }));
afterEach(() => vi.useRealTimers());

describe('targetOf', () => {
  // P3-L (M6b; Decision Log 4): an anchor stored before the cutover names E2's `maws-deliverable://<id>/<app>/<n>`: the
  // record's id is the artifact's, n its n-th version by revision (place n, never revision n), its host the artifact's
  it('reads a legacy deliverable page into its artifact and the place of its version; any other anchor names none', () => {
    expect(targetOf(LEGACY)).toEqual({ kind: 'artifact-page', artifactId: RECORD, revision: null, version: 2 });
    openCard(LEGACY, { appSessionId: PARENT });
    expect(open()?.host).toBe('artifact-page');
    expect(targetOf({ ...ANCHOR, pageUrl: 'https://example.com/' })).toBeNull();
    expect(targetOf({ ...ANCHOR, pageUrl: 'maws-deliverable://not-a-record/App-1/2' })).toBeNull();
    expect(targetOf(fileLineAnchor('/r/x.ts', 3))).toBeNull();
  });
});

describe('an unhosted card', () => {
  const redock = () => openCard(ANCHOR, { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact-page' }, claimMode: 'panel' });

  it('is claimed by the first host only', () => {
    redock();
    const { serial } = open()!;
    expect(open()).toMatchObject({ hostId: null, claimMode: 'panel' });
    expect(claimCard(serial, 'h1')).toBe(true);
    expect(claimCard(serial, 'h2')).toBe(false);
    expect(claimCard(serial, 'h1')).toBe(true); // its own claim again (StrictMode's replay)
    expect(open()!.hostId).toBe('h1');
    expect(claimCard(serial + 1, 'h1')).toBe(false); // not the open card
  });

  it('closes when nobody has claimed it after the deadline; a claimed one stays', () => {
    vi.useFakeTimers();
    redock();
    vi.advanceTimersByTime(CLAIM_DEADLINE_MS - 1);
    expect(open()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(open()).toBeNull();

    redock();
    claimCard(open()!.serial, 'h1');
    vi.advanceTimersByTime(CLAIM_DEADLINE_MS);
    expect(open()).toMatchObject({ hostId: 'h1' });
  });

  it('the deadline of a replaced card leaves its successor alone', () => {
    vi.useFakeTimers();
    redock();
    vi.advanceTimersByTime(CLAIM_DEADLINE_MS / 2);
    redock();
    vi.advanceTimersByTime(CLAIM_DEADLINE_MS / 2);
    expect(open()).not.toBeNull();
  });
});

// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, §C and decision 8): the line a host draws
// in its card's place after a send to the main conversation, by the place it belongs to
describe('the place’s note', () => {
  const ID = '00000000-0000-4000-8000-000000000004';
  const message = (id: string, over: Partial<Intent> = {}) => applyIntent({ id, kind: 'message', to: PARENT, machine: null, pressedAt: 0, stands: 'out', asking: false, hold: null, why: null, code: null, press: 1, hidden: false, after: false, less: false, doubt: false, text: 'the words', doc: null, draft: null, messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: null, ...over });
  const note = (place: string) => useCommentCard.getState().notes.get(place) ?? null;
  const pending = { kind: 'pending', appSessionId: PARENT, intent: ID, title: 'Q3 plan' } as const;

  beforeEach(() => {
    resetPlaceNotes();
    resetIntents();
  });

  it('a sent line leaves after SENT_NOTE_MS; a newer line at the place is not taken by the older one’s timer', () => {
    vi.useFakeTimers();
    notePlace('h1', { kind: 'sent', text: 'Sent to Q3 plan', at: Date.now() });
    vi.advanceTimersByTime(SENT_NOTE_MS - 1);
    expect(note('h1')).toMatchObject({ kind: 'sent', text: 'Sent to Q3 plan' });
    notePlace('h1', { kind: 'sent', text: 'Sent to Q4 plan', at: Date.now() });
    vi.advanceTimersByTime(1);
    expect(note('h1')).toMatchObject({ text: 'Sent to Q4 plan' });
    vi.advanceTimersByTime(SENT_NOTE_MS);
    expect(note('h1')).toBeNull();
  });

  it('a pending line leaves with its message when the person lets that go, and follows no other', () => {
    const other = '00000000-0000-4000-8000-000000000003';
    message(other); // the same words, an older message
    message(ID);
    notePlace('h1', pending);
    message(other, { stands: 'landed' });
    forgetIntent(other);
    expect(note('h1')).toEqual(pending);
    message(ID, { stands: 'not-sent', why: 'Not sent: no' });
    expect(note('h1'), 'it says so in its place').toEqual(pending);
    forgetIntent(ID);
    expect(note('h1')).toBeNull();
  });

  // M3's review, finding 3: a place's line is the newest set for its subject, a key set again counting as new
  it('draws the newest line of a subject: A, then B, then A again draws A’s, a durable pending one included', () => {
    const other = 'b2222222-2222-4222-8222-222222222222' as AppSessionId;
    const a = passKey('browser', 'tab-1', PARENT);
    const b = passKey('browser', 'tab-1', other);
    message(ID);
    const drawn = () => placeNoteOf(useCommentCard.getState().notes, 'browser', 'tab-1');
    notePlace(a, { kind: 'pending', appSessionId: PARENT, intent: ID, title: 'Q3 plan' });
    notePlace(b, { kind: 'sent', text: 'Sent to B', at: Date.now() });
    expect(drawn()).toMatchObject({ kind: 'sent', text: 'Sent to B' });
    notePlace(a, { kind: 'pending', appSessionId: PARENT, intent: ID, title: 'Q3 plan' });
    expect(drawn()).toMatchObject({ kind: 'pending', appSessionId: PARENT });
    notePlace(b, { kind: 'sent', text: 'Sent to B again', at: Date.now() });
    expect(drawn()).toMatchObject({ text: 'Sent to B again' });
    notePlace(a, { kind: 'sent', text: 'Sent to A', at: Date.now() });
    expect(drawn()).toMatchObject({ text: 'Sent to A' });
  });

  // the defect: a message that waits for its machine, or came back from that, reads as if it were being sent
  it('says of a message that waits, or came back, what its own line says', () => {
    const at = { stands: 'waits', why: null, machine: 'mini', until: Date.now(), asking: false, hold: null } as const;
    expect(pendingWords(at, 'Q3 plan')).toMatch(/^Waits for mini until /);
    expect(pendingWords({ ...at, stands: 'asks', why: 'mini is back. Send this now?' }, 'Q3 plan')).toBe('mini is back. Send this now?');
  });

  it('a message that landed, before its line was set or after, makes the line the sent one', () => {
    message(ID, { stands: 'landed' });
    notePlace('h1', pending);
    expect(note('h1')).toMatchObject({ kind: 'sent', text: 'Sent to Q3 plan' });
    const later = '00000000-0000-4000-8000-000000000005';
    message(later);
    notePlace('h2', { ...pending, intent: later });
    message(later, { stands: 'landed' });
    expect(note('h2')).toMatchObject({ kind: 'sent' });
  });
});

// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, M3; §C): the pass. A composing open adds a
// comment to the pass of its host's subject; a host that keeps one unsent comment returns the person to it; a card that
// goes leaves its comment unless nothing is typed in it; a subject or a session that ends takes its passes with it.
describe('the pass', () => {
  const doc = (threadId: string): Anchor => ({ kind: 'artifact-comment', locator: 'ships quarterly', label: 'Q3 plan', artifactId: 'art-1', threadId });
  const docKey = passKey('artifact', 'art-1', PARENT);
  const offs: (() => void)[] = [];
  const host = (hostId: string, holds: 'one' | 'many', subject = 'art-1') => offs.push(registerCardHost(hostId, { kind: holds === 'one' ? 'artifact' : 'artifact-page', subject, holds }));
  beforeEach(() => resetPlaceNotes());
  afterEach(() => offs.splice(0).forEach((off) => off()));
  const texts = (key: string) => useCommentCard.getState().passes.get(key)?.comments.map((c) => c.text) ?? null;
  const editingNow = () => {
    const phase = open()?.phase;
    return phase?.kind === 'composing' ? phase.comment : null;
  };

  it('a `one` host with an unsent comment that has text opens the card on it and adds nothing; one with nothing typed is replaced', () => {
    host('d1', 'one');
    openCard(doc('t1'), { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact', hostId: 'd1' } });
    const first = editingNow();
    openCard(doc('t2'), { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact', hostId: 'd1' } });
    expect(texts(docKey), 'nothing typed in the first: the second takes its place').toEqual(['']);
    expect(editingNow()).not.toBe(first);
    setCommentText(docKey, editingNow()!, 'Monthly?');
    const typed = editingNow();
    closeCard();
    openCard(doc('t3'), { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact', hostId: 'd1' } });
    expect(texts(docKey)).toEqual(['Monthly?']);
    expect(editingNow()).toBe(typed);
  });

  it('a subject that ends, or a session, ends its passes and the card on them; another subject’s stays', () => {
    host('p1', 'many', RECORD);
    host('p2', 'many', 'other-record');
    const key = passKey('artifact-page', RECORD, PARENT);
    const other = passKey('artifact-page', 'other-record', PARENT);
    openCard(ANCHOR, { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact-page', hostId: 'p2' } });
    setCommentText(other, editingNow()!, 'Elsewhere');
    openCard(ANCHOR, { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact-page', hostId: 'p1' } });
    setCommentText(key, editingNow()!, 'Bolder');
    dropSubject('artifact-page', RECORD);
    expect(texts(key)).toBeNull();
    expect(open()).toBeNull();
    expect(texts(other)).toEqual(['Elsewhere']);
    dropSession(PARENT);
    expect(texts(other)).toBeNull();
  });
});
