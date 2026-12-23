// What a sheet's cards draw of a store's presses (the hosted store's H7, KS3, KS6, KS11, KS12; S4, S7, S9): from where
// each press stands and its lines where the host holds them, the verdicts the copy does not show yet, and a copy's age.
import { describe, expect, it } from 'vitest';
import { PRESS_ENDS, PRESS_REFUSALS } from 'org-protocol';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import type { PartCopy, PressStanding, StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import { behindLine, cardPresses, hiddenSettling, queuedWords, standsOver, type CardPress } from './press-words';
import { pinModel } from './test-support/pin';

const W = SHEET_WORDS.store;
const at = '2026-12-06T10:00:00.000Z';
const MODEL = pinModel('answer-applied', 'before')!; // q1 queued under page-0201a001, q2 open
const answer = (key: string, id: string, picks: string[], text = ''): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks, text, by: 'desk' });
const dismiss = (key: string, id: string): SheetLine => ({ v: 1, key, kind: 'dismiss', id, by: 'desk' });
const retract = (key: string, target: string): SheetLine => ({ v: 1, key, kind: 'retract', target, by: 'desk' });
const press = (standing: PressStanding, lines: SheetLine[] | null, key = 'press-1', record = MODEL.session): StorePress<SheetLine> => ({ key, record, recorded: at, lines, standing });
const receipt = (body: Record<string, unknown>, verdicts: Record<string, Record<string, unknown>> = {}): PressStanding => ({ key: 'press-1', state: 'answered', at, receipt: body, verdicts });
const NONE = new Map<string, 'applied' | 'other'>();
const drawn = (presses: StorePress<SheetLine>[], settling = NONE, model: Pick<SheetModel, 'session' | 'open'> = MODEL) => cardPresses(model, { presses, settling, mac: 'studio', live: null });
const Q2 = answer('desk-0001', 'q2', ['Yes'], 'and soon');

describe('cardPresses', () => {
  it('draws an open press’s answer on its question with F4’s words while it waits, its Mac’s once handed, and Take back', () => {
    const expected: CardPress = { key: 'desk-0001', answer: { picks: ['Yes'], text: 'and soon' }, words: 'Sent · waiting for studio', takeBack: true, edit: false, again: null };
    expect(drawn([press({ state: 'waiting' }, [Q2])]).get('q2')).toEqual(expected);
    expect(drawn([press({ state: 'handed' }, [Q2])]).get('q2')).toEqual({ ...expected, words: 'Sent · studio has it' });
  });

  it('draws a dismissal as one, and every answer and dismissal of one Send on its own card', () => {
    const cards = drawn([press({ state: 'waiting' }, [dismiss('desk-0002', 'q1'), Q2])]);
    expect(cards.get('q1')).toMatchObject({ key: 'desk-0002', answer: 'dismiss', words: W.waitingFor('studio') });
    expect(cards.get('q2')).toMatchObject({ key: 'desk-0001', answer: { picks: ['Yes'] } });
  });

  it('draws a press of unknown arrival with Fleet Web’s sentence and Send again of that press, and no other act', () => {
    expect(drawn([press({ state: 'unknown' }, [Q2], 'press-9')]).get('q2')).toEqual({ key: 'desk-0001', answer: { picks: ['Yes'], text: 'and soon' }, words: W.notKnown, takeBack: false, edit: false, again: 'press-9' });
  });

  it('draws nothing of a press whose lines the host does not hold, of a retract, or of a question not open', () => {
    expect(drawn([press({ state: 'waiting' }, null)]).size).toBe(0);
    expect(drawn([press({ state: 'waiting' }, [retract('desk-0003', 'page-0000')])]).size).toBe(0); // a retract of a line no card draws
    expect(drawn([press({ state: 'waiting' }, [answer('desk-0004', 'q9', ['x'])])]).size).toBe(0);
  });

  it('says first that a Take back of a waiting Send of several answers takes all of them back (M4)', () => {
    const two = [press({ state: 'waiting' }, [Q2, dismiss('desk-0002', 'q1')])];
    expect(drawn(two).get('q2')?.takeBackAll).toBe(2);
    expect(drawn(two).get('q1')?.takeBackAll).toBe(2);
    expect(drawn([press({ state: 'waiting' }, [Q2])]).get('q2')?.takeBackAll).toBeUndefined();
    expect(drawn([press({ state: 'handed' }, [Q2, dismiss('desk-0002', 'q1')])]).get('q2')?.takeBackAll).toBeUndefined(); // a handed one is retracted line by line
  });

  it('takes Take back and Edit off the card whose answer a retract still out targets, the copy’s queued one or a press’s (M4)', () => {
    const queued = drawn([press({ state: 'waiting' }, [retract('desk-0003', 'page-0201a001')])]).get('q1');
    expect(queued).toEqual({ key: 'page-0201a001', answer: { picks: MODEL.open[0]!.queued!.picks, text: MODEL.open[0]!.queued!.text }, words: SHEET_WORDS.queued, takeBack: false, edit: false, again: null });
    const handed = press({ state: 'handed' }, [Q2], 'press-1');
    const out = drawn([handed, press({ state: 'handed' }, [retract('desk-0003', 'desk-0001')], 'press-2')]).get('q2');
    expect(out).toMatchObject({ key: 'desk-0001', words: W.handedTo('studio'), takeBack: false, edit: false, again: null });
    // the retract's own arrival not known: KS6's words, with Send again of the retract's press
    expect(drawn([handed, press({ state: 'unknown' }, [retract('desk-0003', 'desk-0001')], 'press-2')]).get('q2')).toMatchObject({ words: W.notKnown, takeBack: false, again: 'press-2' });
    // once the retract has its verdict, it is out no more
    const decided = press({ key: 'press-2', state: 'answered', at, receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'desk-0003': { verdict: 'too-late', kind: 'retract', at, target: 'desk-0001' } } }, [retract('desk-0003', 'desk-0001')], 'press-2');
    expect(drawn([handed, decided]).get('q2')).toMatchObject({ takeBack: true });
  });

  it('draws an applied line the copy shows open with no queue as updating, with its words where the host holds them and none where it holds no lines (M4)', () => {
    const applied = (lines: SheetLine[] | null) => press(receipt({ sheet: 'appended', lines: 1 }, { 'desk-0001': { verdict: 'applied', kind: 'answer', at, id: 'q2' } }), lines);
    const settling = new Map([['q2', 'applied' as const]]);
    expect(drawn([applied([Q2])], settling).get('q2')).toEqual({ key: 'desk-0001', answer: { picks: ['Yes'], text: 'and soon' }, words: W.appliedUpdating('studio'), takeBack: false, edit: false, again: null });
    expect(drawn([applied(null)], settling).get('q2')).toEqual({ key: 'desk-0001', answer: null, words: W.appliedUpdating('studio'), takeBack: false, edit: false, again: null });
    expect(drawn([], settling).has('q2')).toBe(false); // nothing of the line is known
    // a hidden row's verdict is no card's, whatever the presses hold of it
    const dismissed = press(receipt({ sheet: 'appended', lines: 1 }, { 'desk-0002': { verdict: 'applied', kind: 'dismiss', at, id: 'q9' } }), [dismiss('desk-0002', 'q9')]);
    expect(drawn([dismissed], new Map([['q9', 'applied' as const]])).has('q9')).toBe(false);
  });

  it('leaves an Edit’s answer standing over the queued one its retract targets (M4)', () => {
    const edit = press({ state: 'waiting' }, [retract('desk-0003', 'page-0201a001'), answer('desk-0004', 'q1', ['Passkeys'])]);
    expect(drawn([edit]).get('q1')).toMatchObject({ key: 'desk-0004', answer: { picks: ['Passkeys'], text: '' }, words: W.waitingFor('studio'), takeBack: true });
  });

  it('reads an appended line with no verdict yet as queued, in the words of the receipt’s evidence (H4’s table)', () => {
    const queued = (body: Record<string, unknown>) => drawn([press(receipt({ sheet: 'appended', lines: 1, ...body }), [Q2])]).get('q2');
    expect(queued({ running: false, startSet: 4 })).toMatchObject({ words: SHEET_WORDS.queuedStopped, takeBack: true, edit: false });
    expect(queued({ running: true, startSet: 3 })?.words).toBe(W.startWait('studio'));
    expect(queued({ running: true, startSet: null })?.words).toBe(W.startWait('studio'));
    expect(queued({ running: true, startSet: 4 })?.words).toBe(SHEET_WORDS.queued);
    expect(queued({})?.words).toBe(SHEET_WORDS.queued);
    expect(cardPresses(MODEL, { presses: [press(receipt({ sheet: 'appended', lines: 1 }), [Q2])], settling: NONE, mac: 'studio', live: false }).get('q2')?.words).toBe(SHEET_WORDS.queuedStopped);
  });

  it('offers Edit on an appended line the copy shows queued too, as the sheet does today', () => {
    const shown = answer('page-0201a001', 'q1', ['OAuth']);
    expect(drawn([press(receipt({ sheet: 'appended', lines: 1 }), [shown])]).get('q1')).toMatchObject({ key: 'page-0201a001', takeBack: true, edit: true });
  });

  it('draws nothing of a line with a verdict, nor of a press that ended with nothing appended: those are the model’s and the memory’s', () => {
    expect(drawn([press(receipt({ sheet: 'appended', lines: 1 }, { 'desk-0001': { verdict: 'stale', kind: 'answer', at, id: 'q2', current: 2 } }), [Q2])]).size).toBe(0);
    expect(drawn([press(receipt({ sheet: 'none' }), [Q2])]).size).toBe(0);
    expect(drawn([press(receipt({ sheet: 'fell-back', fallback: { why: 'asked' } }), [Q2])]).size).toBe(0);
    expect(drawn([press(receipt({ unreadable: 1 }), [Q2])]).size).toBe(0);
    for (const refusal of PRESS_REFUSALS) expect(drawn([press({ key: 'press-1', state: 'answered', at, refusal }, [Q2])]).size).toBe(0);
    for (const end of PRESS_ENDS) expect(drawn([press({ key: 'press-1', state: 'answered', at, end }, [Q2])]).size).toBe(0);
  });

  it('reads only the presses of this sheet’s record: another sheet’s q2 is its own', () => {
    const other = press({ state: 'waiting' }, [answer('desk-0006', 'q2', ['No'])], 'press-7', '5eed0000-0000-4000-8000-0000000000ff');
    expect(drawn([other]).size).toBe(0);
    expect(drawn([press({ state: 'unknown' }, [Q2]), other]).get('q2')).toMatchObject({ key: 'desk-0001', words: W.notKnown });
  });

  it('says which presses stand over their card’s answer: every one but a press the copy shows queued', () => {
    const cards = drawn([press({ state: 'waiting' }, [Q2]), press(receipt({ sheet: 'appended', lines: 1 }), [answer('page-0201a001', 'q1', ['OAuth'])], 'press-2')]);
    expect(standsOver(cards.get('q2'))).toBe(true);
    expect(standsOver(cards.get('q1'))).toBe(false);
    expect(standsOver(undefined)).toBe(false);
  });

  it('lets a later press on a question stand over an earlier one', () => {
    const later = answer('desk-0005', 'q2', ['No']);
    expect(drawn([press({ state: 'unknown' }, [Q2], 'press-1'), press({ state: 'waiting' }, [later], 'press-2')]).get('q2')).toMatchObject({ key: 'desk-0005', words: W.waitingFor('studio') });
  });

  it('draws a question whose line was applied, and the copy still shows queued, with no Take back and no Edit (KS11)', () => {
    expect(drawn([], new Map([['q1', 'applied']])).get('q1')).toEqual({ key: 'page-0201a001', answer: { picks: ['OAuth'], text: 'OAuth first; passkeys later.' }, words: W.appliedUpdating('studio'), takeBack: false, edit: false, again: null });
    expect(drawn([], new Map([['q2', 'applied']])).size).toBe(0); // the body shows nothing queued there to say it of
  });

  it('keeps an appended line that settles in its settling words, and an open press over it in its own', () => {
    const shown = answer('page-0201a001', 'q1', ['OAuth']);
    expect(drawn([press(receipt({ sheet: 'appended', lines: 1 }), [shown])], new Map([['q1', 'applied']])).get('q1')?.words).toBe(W.appliedUpdating('studio'));
  });
});

describe('hiddenSettling', () => {
  it('names a hidden row whose dismissal has a verdict the copy does not show yet, applied or not (KS11)', () => {
    const model = pinModel('stopped-queue', 'before')!; // q2 hidden
    expect(hiddenSettling(model, new Map([['q2', 'other']]), 'studio')).toEqual(new Map([['q2', W.updatingFrom('studio')]]));
    expect(hiddenSettling(model, new Map([['q2', 'applied']]), 'studio').get('q2')).toBe(W.updatingFrom('studio'));
    expect(hiddenSettling(model, NONE, 'studio').size).toBe(0);
  });
});

describe('queuedWords', () => {
  it('says a stopped session’s queue as the sheet does today, whatever the summary says', () => {
    expect(queuedWords({ sheet: 'appended', lines: 1, running: false, startSet: 4 }, 'studio', true)).toBe(SHEET_WORDS.queuedStopped);
  });
});

describe('behindLine (KS3, S9)', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  const copy = (extra: Partial<PartCopy>): PartCopy => ({ listed: null, heard: null, gone: false, on: true, readOnly: false, set: 4, ...extra });
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('says nothing of a copy whose machine called a minute ago, whatever the copy’s own time', () => {
    expect(behindLine(copy({ heard: ago(60_000), listed: ago(3_600_000) }), 'studio', now)).toBeNull();
  });

  it('says the copy’s time where its machine last called an hour ago, the full time as its title', () => {
    const line = behindLine(copy({ heard: ago(3_600_000), listed: ago(2 * 3_600_000) }), 'studio', now);
    expect(line?.text).toBe('studio · copy from 2h ago');
    expect(line?.exact).toBeTruthy();
  });

  it('says that the Mac is offline, and since when, where the surface knows it', () => {
    const at = (since: string | null) => behindLine(copy({ heard: ago(0), listed: ago(3 * 3_600_000), reachable: { since } }), 'studio', now)?.text;
    expect(at(ago(2 * 3_600_000))).toBe('studio is offline · as of 2h ago');
    expect(at(ago(30_000))).toBe('studio is offline · as of just now');
    expect(at(null)).toBe('studio is offline');
    expect(behindLine(copy({ heard: ago(3_600_000), listed: ago(3_600_000), reachable: true }), 'studio', now)).toBeNull();
  });

  it('is behind past the bound and not at it', () => {
    expect(behindLine(copy({ heard: ago(10 * 60_000), listed: ago(30_000) }), 'studio', now)).toBeNull();
    expect(behindLine(copy({ heard: ago(10 * 60_000 + 1), listed: ago(30_000) }), 'studio', now)?.text).toBe(W.copyJustNow('studio'));
  });

  it('says there is no copy yet where the hub holds no list, and nothing for a part the hub dropped', () => {
    expect(behindLine(copy({ heard: null }), 'studio', now)).toEqual({ text: W.noCopy('studio') });
    expect(behindLine(copy({ heard: null, gone: true }), 'studio', now)).toBeNull();
  });
});
