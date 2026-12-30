// What a sheet's cards draw of a store's presses (the hosted store's H7, KS3, KS6, KS11, KS12; S4, S7, S9): from where
// each press stands and its lines where the host holds them, the verdicts the copy does not show yet, and a copy's age.
import { describe, expect, it } from 'vitest';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import type { PartCopy, PressStanding, StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import { behindLine, cardPresses, type CardPress } from './press-words';
import { pinModel } from './test-support/pin';

const W = SHEET_WORDS.store;
const at = '2026-12-06T10:00:00.000Z';
const MODEL = pinModel('answer-applied', 'before')!; // q1 queued under page-0201a001, q2 open
const answer = (key: string, id: string, picks: string[], text = ''): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks, text, by: 'desk' });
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

  it('reads an appended line with no verdict yet as queued, in the words of the receipt’s evidence (H4’s table)', () => {
    const queued = (body: Record<string, unknown>) => drawn([press(receipt({ sheet: 'appended', lines: 1, ...body }), [Q2])]).get('q2');
    expect(queued({ running: false, startSet: 4 })).toMatchObject({ words: SHEET_WORDS.queuedStopped, takeBack: true, edit: false });
    expect(queued({ running: true, startSet: 3 })?.words).toBe(W.startWait('studio'));
    expect(queued({ running: true, startSet: null })?.words).toBe(W.startWait('studio'));
    expect(queued({ running: true, startSet: 4 })?.words).toBe(SHEET_WORDS.queued);
    expect(queued({})?.words).toBe(SHEET_WORDS.queued);
    expect(cardPresses(MODEL, { presses: [press(receipt({ sheet: 'appended', lines: 1 }), [Q2])], settling: NONE, mac: 'studio', live: false }).get('q2')?.words).toBe(SHEET_WORDS.queuedStopped);
  });

  it('does not suggest a dismissal may start the stopped session while the copy still shows the question', () => {
    const dismiss: SheetLine = { v: 1, key: 'desk-0002', kind: 'dismiss', id: 'q2', by: 'desk' };
    const appended = receipt({ sheet: 'appended', lines: 1, running: false });
    expect(drawn([press(appended, [dismiss])]).get('q2')).toMatchObject({ answer: 'dismiss', words: SHEET_WORDS.queuedWord });
  });

  it('reads only the presses of this sheet’s record: another sheet’s q2 is its own', () => {
    const other = press({ state: 'waiting' }, [answer('desk-0006', 'q2', ['No'])], 'press-7', '5eed0000-0000-4000-8000-0000000000ff');
    expect(drawn([other]).size).toBe(0);
    expect(drawn([press({ state: 'unknown' }, [Q2]), other]).get('q2')).toMatchObject({ key: 'desk-0001', words: W.notKnown });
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
});
