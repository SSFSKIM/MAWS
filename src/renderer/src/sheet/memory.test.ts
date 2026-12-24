// The surface's memory meeting a new model (S13 to S15; the C3 plan's §G, `reconcile`), and the acts that change it.
import { describe, expect, it } from 'vitest';
import type { SheetModel, SheetQuestion } from '@shared/sheet/model';
import { modelOfView, viewItems, type SheetViewWhole } from '@shared/sheet/view';
import type { QuestionDraft } from '@shared/sheet/words';
import { EMPTY_MEMORY, attach, closeNote, editDraft, reconcile, settle, startSend, type SheetMemory } from './memory';
import { pinModel } from './test-support/pin';
import { CLASH, CLASH_REVISED, sheetOf } from './test-support/questions';

const model = (name: string, side: 'before' | 'after'): SheetModel => pinModel(name, side)!;
const question = (m: SheetModel, id: string): SheetQuestion => m.open.find((q) => q.id === id)!;
const draft = (revision: number, extra: Partial<QuestionDraft> = {}): QuestionDraft => ({ revision, picks: [], text: '', images: [], ...extra });
const withDrafts = (entries: [string, QuestionDraft][], rest: Partial<SheetMemory> = {}): SheetMemory => ({ ...EMPTY_MEMORY, drafts: new Map(entries), ...rest });

describe('reconcile', () => {
  it('marks a question whose revision passed the one seen, and leaves its draft at the revision it was typed against', () => {
    const typed = draft(1, { text: 'Shuttle times matter.' });
    const next = reconcile(withDrafts([['q1', typed]], { seen: new Map([['q1', 1]]) }), model('answer-stale', 'after'));
    expect(next.marked.has('q1')).toBe(true);
    expect(next.drafts.get('q1')).toEqual(typed);
    expect(next.seen.get('q1')).toBe(1);
  });

  it("drops the draft, the seen revision and the mark of a question the model no longer lists (closed-withdrawn)", () => {
    const m = model('closed-withdrawn', 'after');
    const memory = withDrafts([['q1', draft(1, { text: 'kept' })], ['q2', draft(1, { text: 'gone' })]], { seen: new Map([['q1', 1], ['q2', 1]]), marked: new Set(['q2']) });
    const next = reconcile(memory, m);
    expect([...next.drafts.keys()]).toEqual(['q1']);
    expect([...next.seen.keys()]).toEqual(['q1']);
    expect(next.marked.size).toBe(0);
  });

  it('drops the draft an act carried once the model knows the act, and keeps one the person typed since', () => {
    const sent = draft(1, { picks: ['OAuth'] });
    const act = { key: 'page-0201a001', kind: 'answer' as const, id: 'q1', draft: sent, sentAt: 0, state: 'sending' as const, note: null };
    expect(reconcile(withDrafts([['q1', sent]], { acts: [act] }), model('answer-applied', 'before')).drafts.has('q1')).toBe(false);
    const typed = draft(1, { text: 'new words' });
    expect(reconcile(withDrafts([['q1', typed]], { acts: [act] }), model('answer-applied', 'before')).drafts.get('q1')).toBe(typed);
  });

  it('restores the draft of an act refused as stale, at the revision it was sent against, and marks its question; once', () => {
    const sent = draft(1, { picks: ['OAuth'], text: 'Shuttle times matter.' });
    const memory: SheetMemory = { ...EMPTY_MEMORY, seen: new Map([['q1', 2]]), acts: [{ key: 'page-0301a001', kind: 'answer', id: 'q1', draft: sent, sentAt: 0, state: 'sending', note: null }] };
    const next = reconcile(memory, model('answer-stale', 'after'));
    expect(next.drafts.get('q1')).toEqual(sent);
    expect(next.marked.has('q1')).toBe(true);
    expect(next.acts[0].state).toBe('stale');
    const edited = editDraft(next, question(model('answer-stale', 'after'), 'q1'), draft(2, { picks: ['Passkeys'] }));
    expect(reconcile(edited, model('answer-stale', 'after')).drafts.get('q1')).toEqual(draft(2, { picks: ['Passkeys'] }));
  });

  it('keeps an act that came second, with its note, until the person closes it (two-surfaces)', () => {
    const memory: SheetMemory = { ...EMPTY_MEMORY, acts: [{ key: 'cli-0401b002', kind: 'answer', id: 'q1', draft: draft(1, { picks: ['OAuth'] }), sentAt: 0, state: 'sending', note: null }] };
    const next = reconcile(memory, model('two-surfaces', 'after'));
    expect(next.acts).toMatchObject([{ key: 'cli-0401b002', state: 'closed', note: 'q1 was already answered' }]);
    expect(reconcile(next, model('two-surfaces', 'after'))).toBe(next);
    expect(closeNote(next, 'cli-0401b002').acts).toEqual([]);
  });

  it('says of a Take back too late for a dismissal that the question was dismissed, never that an answer was delivered', () => {
    const m = model('dismiss-applied', 'after');
    const late: SheetModel = { ...m, sent: [...m.sent, { key: 'page-0601r002', state: 'too-late', verdict: 'too-late', kind: 'retract', at: '2026-11-23T10:00:01.000Z', target: 'page-0601d001' }] };
    const memory: SheetMemory = { ...EMPTY_MEMORY, acts: [{ key: 'page-0601r002', kind: 'retract', id: 'q1', draft: null, sentAt: 0, state: 'sending', note: null }] };
    expect(reconcile(memory, late).acts).toMatchObject([{ state: 'too-late', note: 'q1 was already dismissed' }]);
  });
});

describe('the acts', () => {
  const line = { v: 1 as const, key: 'maws-k-0001', kind: 'answer' as const, id: 'q1', revision: 2, picks: ['OAuth'], by: 'maws' as const };
  const lines = [line];

  it('holds the exact lines of a Send from the press until the door answers, under its attempt, and records an act per line', () => {
    const typed = draft(2, { picks: ['OAuth'] });
    const held = startSend(withDrafts([['q1', typed]]), lines, 5, 'attempt-1', { drafts: new Map([['q1', typed]]) });
    expect(held.sending).toEqual({ attempt: 'attempt-1', lines, state: 'sending', note: null });
    expect(held.acts).toEqual([{ key: 'maws-k-0001', kind: 'answer', id: 'q1', draft: typed, sentAt: 5, state: 'sending', note: null }]);

    const failed = settle(held, 'attempt-1', { ok: false, why: 'failed', message: 'timed out' });
    expect(failed.sending).toEqual({ attempt: 'attempt-1', lines, state: 'failed', note: 'timed out' });
    expect(failed.drafts.get('q1')).toBe(typed);
    expect(failed.acts[0].state).toBe('failed');
    expect(settle(failed, 'attempt-1', { ok: true, results: [] })).toBe(failed); // settled once: a failed hold waits for Send again

    expect(startSend(failed, lines, 9, 'attempt-3', { drafts: failed.drafts })).toBe(failed); // a new Send while one is held takes nothing
    expect(startSend(failed, lines, 9, 'attempt-3', { drafts: failed.drafts, over: 'attempt-0' })).toBe(failed); // sent again over a hold that is gone
    const again = startSend(failed, failed.sending!.lines, 9, 'attempt-2', { drafts: failed.drafts, over: 'attempt-1' });
    expect(again.acts).toHaveLength(1);
    expect(again.acts[0]).toMatchObject({ key: 'maws-k-0001', state: 'sending', sentAt: 9 });

    const done = settle(again, 'attempt-2', { ok: true, results: [{ key: 'maws-k-0001', state: 'queued' }] });
    expect(done.sending).toBeNull();
    expect(done.drafts.get('q1')).toBe(typed); // until the model knows the act
  });

  it('settles only the attempt it answers: a late answer of an earlier attempt changes nothing', () => {
    const typed = draft(2, { picks: ['OAuth'] });
    const held = startSend(withDrafts([['q1', typed]]), lines, 0, 'attempt-2', { drafts: new Map([['q1', typed]]) });
    expect(settle(held, 'attempt-1', { ok: true, results: [] })).toBe(held);
    expect(settle(held, 'attempt-1', { ok: false, why: 'failed', message: 'late' })).toBe(held);
    expect(settle(EMPTY_MEMORY, 'attempt-1', { ok: true, results: [] })).toBe(EMPTY_MEMORY);
  });

  it('releases a Send the door refused, keeps every draft and says why', () => {
    const typed = draft(2, { picks: ['OAuth'] });
    const released = settle(startSend(withDrafts([['q1', typed]]), lines, 0, 'attempt-1', { drafts: new Map([['q1', typed]]) }), 'attempt-1', { ok: false, why: 'no-sheet', message: 'The door said no.' });
    expect(released.sending).toBeNull();
    expect(released.drafts.get('q1')).toBe(typed);
    expect(released.acts.map((act) => [act.state, act.note])).toEqual([['failed', 'Not sent: The door said no.']]);
  });
});

describe('a verdict on an answer this surface sent', () => {
  const sent = draft(1, { text: 'Earlier.' });
  const line = { v: 1 as const, key: 'maws-k-0008', kind: 'answer' as const, id: 'q4', revision: 1, text: 'Earlier.', by: 'maws' as const };
  const held = settle(startSend(withDrafts([['q4', sent]]), [line], 0, 'a', { drafts: new Map([['q4', sent]]) }), 'a', { ok: true, results: [] });
  const verdict = (state: 'stale' | 'retracted', open = [CLASH]) =>
    sheetOf(open, { sent: [state === 'stale' ? { key: line.key, state, verdict: state, kind: 'answer', at: '2026-11-24T00:00:00.000Z', id: 'q4', current: 2 } : { key: line.key, state, verdict: state, kind: 'answer', at: '2026-11-24T00:00:00.000Z', id: 'q4' }] });

  it('stale: keeps a newer draft the person wrote meanwhile, and still marks the card', () => {
    const newer = draft(1, { text: 'Later, and better.' });
    const next = reconcile(editDraft(held, CLASH, newer), verdict('stale'));
    expect(next.drafts.get('q4')).toBe(newer);
    expect(next.marked.has('q4')).toBe(true);
    expect(next.acts[0].state).toBe('stale');
  });

  it('retracted, the first verdict seen: retires the draft it sent, but not a newer one', () => {
    expect(reconcile(held, verdict('retracted')).drafts.has('q4')).toBe(false);
    const newer = draft(1, { text: 'Later, and better.' });
    expect(reconcile(editDraft(held, CLASH, newer), verdict('retracted')).drafts.get('q4')).toBe(newer);
  });
});

describe('a late image', () => {
  const path = 'uploads/maws-late.png';

  it('joins the draft as it is now, at the revision it was typed against, without confirming it', () => {
    const carried = draft(1, { text: 'typed against revision 1' });
    const next = attach(withDrafts([['q4', carried]], { marked: new Set(['q4']) }), CLASH_REVISED, path);
    expect(next.drafts.get('q4')).toEqual({ ...carried, images: [path] });
    expect(next.marked.has('q4')).toBe(true);
  });

  it('starts a draft of its own when the card has none, and never holds more than eight', () => {
    expect(attach(EMPTY_MEMORY, CLASH, path).drafts.get('q4')).toEqual(draft(1, { images: [path] }));
    const full = draft(1, { text: 'x', images: Array.from({ length: 8 }, (_, i) => `uploads/maws-${i}.png`) });
    const memory = withDrafts([['q4', full]]);
    expect(attach(memory, CLASH, path)).toBe(memory);
  });

  it('waits in a draft of its own when the draft it was pasted into was already sent, and joins it again if that comes back', () => {
    const sent = draft(1, { text: 'sent words' });
    const held = startSend(withDrafts([['q4', sent]]), [{ v: 1, key: 'maws-k-0005', kind: 'answer', id: 'q4', revision: 1, text: 'sent words', by: 'maws' }], 0, 'a', { drafts: new Map([['q4', sent]]) });
    const late = attach(held, CLASH, path);
    expect(late.drafts.get('q4')).toEqual(draft(1, { images: [path] }));
    expect(late.acts[0].draft).toBe(sent);
    const refused = settle(late, 'a', { ok: false, why: 'refused', message: 'no' });
    expect(refused.drafts.get('q4')).toEqual({ ...sent, images: [path] });
  });

  it('stays a draft when it landed between the Send drawn and the Send applied, and the answer is then queued', () => {
    const typed = draft(1, { text: 'Earlier.' });
    const seen = withDrafts([['q4', typed]]); // the memory Send was drawn from
    const line = { v: 1 as const, key: 'maws-k-0007', kind: 'answer' as const, id: 'q4', revision: 1, text: 'Earlier.', by: 'maws' as const };
    const landed = attach(seen, CLASH, path); // the image's update, applied first
    const held = startSend(landed, [line], 0, 'a', { drafts: seen.drafts });
    expect(held.acts[0].draft).toBe(typed);
    const sent = settle(held, 'a', { ok: true, results: [{ key: line.key, state: 'queued' }] });
    const queued = reconcile(sent, sheetOf([CLASH], { sent: [{ key: line.key, state: 'queued', kind: 'answer', id: 'q4' }] }));
    expect(queued.drafts.get('q4')).toEqual({ ...typed, images: [path] });
  });
});

// The question sheet's C6.1 (M1): a remote surface's model is a view's and what lookups said (`modelOfView`). A view
// holds no verdict, so an act the surface sent resolves only once a lookup answers its key.
describe('reconcile, over a model made from a remote view', () => {
  const viewOf = (m: SheetModel, items = viewItems(m)): SheetViewWhole => ({ session: m.session, exists: true, seq: m.seq, cut: '0'.repeat(32), items, door: { known: false } });
  const sent = draft(1, { picks: ['OAuth'] });
  const act = { key: 'page-0201a001', kind: 'answer' as const, id: 'q1', draft: sent, sentAt: 0, state: 'sending' as const, note: null };
  const after = model('answer-applied', 'after');
  const lookedUp = { sent: after.sent.filter((entry) => entry.key === act.key), closed: after.closed };

  it('retires the draft the act carried on the lookup’s verdict alone, while a view read before the line was queued still lists its question', () => {
    const before = model('answer-applied', 'before');
    const unqueued = viewOf(before, viewItems(before).filter((item) => item.part !== 'sent')); // q1 and q2 open, no line queued yet
    const memory = withDrafts([['q1', sent]], { acts: [act] });
    const alone = reconcile(memory, modelOfView(unqueued)!.model);
    expect(alone.drafts.get('q1')).toBe(sent);
    expect(alone.acts).toEqual([act]);
    const told = reconcile(memory, modelOfView(unqueued, lookedUp)!.model);
    expect(told.drafts.has('q1')).toBe(false);
    expect(told.acts).toEqual([{ ...act, state: 'accepted' }]);
  });
});
