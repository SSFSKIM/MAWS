// The window's store of the machine's question sheets (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md
// §F, M2): the summaries, connected in lane A's order (subscribe, list, then what raced the list), and the models of the
// sessions something shows, each read applied only when no later read of that session was.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { SheetClosed, SheetModel, SheetQuestion, SheetSent, SheetSummary } from '@shared/sheet/model';
import { NEUTRAL_DOOR, SHEET_LOOKUP_MAX, type SheetViewItem, type SheetViewPage } from '@shared/sheet/view';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { hostStatus } from '../test-support/host-status';
import { EMPTY_MEMORY, reconcile, type SentAct } from '../sheet/memory';
import {
  connectSheets,
  forgetSheets,
  listSheets,
  resetSheetStore,
  selectSheetHeld,
  selectSheetsHeld,
  selectSheetMemory,
  selectSheetModel,
  selectSheetSession,
  selectSheetSessions,
  selectShownSheet,
  selectSheetSummary,
  SHEET_READ_RESTARTS,
  SHEET_RETRY_MS,
  sheetKey,
  updateSheetMemory,
  useSheets,
  watchSheet,
} from './sheet';

const A = '5eed0000-0000-4000-8000-0000000000a1';
const B = '5eed0000-0000-4000-8000-0000000000b2';
const C = '5eed0000-0000-4000-8000-0000000000c3';
const APP = at('app-a') as AppSessionId;
const summary = (session: string, extra: Partial<SheetSummary> = {}): SheetSummary => ({
  session, appSessionId: null, title: null, live: null, seq: 1, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: '2026-11-23T09:59:00.000Z', unreadable: false, ...extra,
});
const model = (session: string, seq: number): SheetModel => ({ v: 1, session, seq, open: [], hidden: [], sent: [], pending: [], closed: {} });
const KNOWN = { known: true, available: true } as const;

beforeEach(() => resetSheetStore());
afterEach(() => void vi.useRealTimers());

describe('connectSheets', () => {
  it('subscribes before it lists, and applies a change that raced the list after it', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    expect(fake.calls.slice(0, 3)).toEqual(['on sheet.changed', 'on host.status', 'invoke sheet.list']);
    fake.event('sheet.changed', { session: A, summary: summary(A, { seq: 2, queued: 1 }) }); // a record changed while the list was out
    fake.event('sheet.changed', { session: B, summary: summary(B) }); // and one appeared
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    expect(useSheets.getState().summaries.get(A)).toMatchObject({ seq: 2, queued: 1 }); // the change that raced it wins
    expect(useSheets.getState().summaries.has(B)).toBe(true);
    expect(useSheets.getState().door).toEqual({ known: false });
    fake.event('sheet.changed', { session: B, summary: null });
    expect(useSheets.getState().summaries.has(B)).toBe(false);
    off();
  });

  it('lists again when the machine’s host is heard after a refusal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.fail('sheet.list', 'machine is restarting', 'host_unavailable');
    expect(useSheets.getState().summaries.size).toBe(0);
    fake.event('host.status', hostStatus());
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    expect(useSheets.getState().summaries.has(A)).toBe(true);
    off();
    warn.mockRestore();
  });

  it('lists again at every new connection to the machine’s host, so a record that went while it was down goes, and reads every watched session again', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A), summary(B)], door: { known: false } });
    const unwatch = watchSheet(A);
    await fake.reply('sheet.read', { model: model(A, 1), door: KNOWN });
    fake.event('host.status', hostStatus(), OTHER_MACHINE); // another machine's host: not this store's
    expect(fake.invoked('sheet.list')).toHaveLength(1);
    fake.event('host.status', hostStatus()); // mawsd restarted; B's record was removed while it was down
    expect(fake.invoked('sheet.list')).toHaveLength(2);
    fake.event('sheet.changed', { session: A, summary: summary(A, { seq: 3 }) }); // raced the list: held, applied after it
    await fake.reply('sheet.read', { model: model(A, 3), door: KNOWN }); // the change's own read
    await fake.reply('sheet.list', { sessions: [summary(A, { seq: 2 })], door: KNOWN });
    expect([...useSheets.getState().summaries.keys()]).toEqual([A]);
    expect(useSheets.getState().summaries.get(A)?.seq).toBe(3);
    expect(fake.invoked('sheet.read')).toHaveLength(3); // and the watched session is read again after the list
    await fake.reply('sheet.read', { model: model(A, 3), door: KNOWN });
    expect(selectSheetModel(useSheets.getState(), A)?.seq).toBe(3);
    unwatch();
    off();
  });

  it('lists once more when the host is heard while a list is out, whose answer may be older than the host’s return', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    fake.event('host.status', hostStatus());
    fake.event('host.status', hostStatus());
    expect(fake.invoked('sheet.list')).toHaveLength(1);
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    expect(fake.invoked('sheet.list')).toHaveLength(2);
    await fake.reply('sheet.list', { sessions: [], door: { known: false } });
    expect(useSheets.getState().summaries.size).toBe(0);
    expect(fake.invoked('sheet.list')).toHaveLength(2);
    off();
    fake.event('host.status', hostStatus()); // disconnected: no list
    expect(fake.invoked('sheet.list')).toHaveLength(2);
  });

  it('finds an app session’s record by its summary', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A, { appSessionId: APP })], door: { known: false } });
    expect(selectSheetSession(useSheets.getState(), APP)).toBe(A);
    expect(selectSheetSession(useSheets.getState(), at('app-b') as AppSessionId)).toBeNull();
    off();
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): a session the engine continued in its
  // background host joins two records, the old session's and its successor's. With no item named, its sheet is the
  // record's current engine session's, failing that the newest earlier id's that has one; every one is still listed.
  it('finds a continued session’s sheet: the current engine session’s, else the newest earlier one’s; and lists them all', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A, { appSessionId: APP }), summary(B, { appSessionId: APP }), summary(C, { appSessionId: at('app-b') as AppSessionId })], door: { known: false } });
    const state = useSheets.getState();
    expect(selectSheetSession(state, APP, { terminal: false, engineSession: B, chain: [A] }), 'the current one’s').toBe(B);
    expect(selectSheetSession(state, APP, { terminal: false, engineSession: C, chain: [A, B] }), 'the newest earlier one with a record').toBe(B);
    expect(selectSheetSession(state, APP, { terminal: false, engineSession: C, chain: [A] })).toBe(A);
    expect(selectSheetSessions(state, APP, { terminal: false, engineSession: A, chain: [] })).toEqual([A, B]);
    expect(selectSheetSessions(state, APP, { terminal: false, engineSession: B, chain: [A] })).toEqual([B, A]);
    expect(selectSheetSessions(state, at('app-c') as AppSessionId)).toEqual([]);
    off();
  });

  // The question sheet's C8 (N20): a moved conversation's record is one, under its storage session's key, naming the
  // session that keeps it; it comes first for the app session whose engine session keeps it, and two records stay two
  it('finds a moved conversation’s sheet first by its keeper, and lists a record that fell back beside the successor’s own', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    // A's record, kept by C (the app session's engine session now); B's own record, an earlier one's
    await fake.reply('sheet.list', { sessions: [summary(B, { appSessionId: APP }), summary(A, { appSessionId: APP, keeper: C })], door: { known: false } });
    const state = useSheets.getState();
    expect(selectSheetSessions(state, APP, { terminal: false, engineSession: C, chain: [A, B] }), 'the record C keeps first').toEqual([A, B]);
    expect(selectSheetSession(state, APP, { terminal: false, engineSession: C, chain: [A, B] })).toBe(A);
    off();
    // the fallback: A's record names no keeper, and C has a record of its own, which is the session's sheet
    const fell = { ...state, summaries: new Map([[A, summary(A, { appSessionId: APP })], [C, summary(C, { appSessionId: APP })]]) };
    expect(selectSheetSessions(fell, APP, { terminal: false, engineSession: C, chain: [A] })).toEqual([C, A]);
    // each reopens: an open naming the record that fell back shows it, beside the successor's own and alone
    const known = { terminal: false, engineSession: C, chain: [A] };
    expect(selectShownSheet(fell, APP, known, A), 'beside the successor’s own').toBe(A);
    expect(selectShownSheet(fell, APP, known, null), 'the session’s own, by default').toBe(C);
    const alone = { ...state, summaries: new Map([[A, summary(A, { appSessionId: APP, movedTo: C })]]) };
    expect(selectShownSheet(alone, APP, known, A), 'alone').toBe(A);
  });
});

describe('watchSheet', () => {
  it('reads a model when a session is first watched and at each change of it while watched, and forgets it at the last unwatch', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    const first = watchSheet(A);
    const second = watchSheet(A); // counted: one read
    expect(fake.invoked('sheet.read')).toEqual([{ session: A }]);
    await fake.reply('sheet.read', { model: model(A, 1), door: KNOWN });
    expect(selectSheetModel(useSheets.getState(), A)).toEqual(model(A, 1));
    expect(useSheets.getState().door).toEqual(KNOWN);
    fake.event('sheet.changed', { session: A, summary: summary(A, { seq: 2 }) });
    fake.event('sheet.changed', { session: B, summary: summary(B) }); // not watched: no read
    expect(fake.invoked('sheet.read')).toHaveLength(2);
    await fake.reply('sheet.read', { model: model(A, 2), door: KNOWN });
    expect(selectSheetModel(useSheets.getState(), A)?.seq).toBe(2);
    first();
    expect(selectSheetModel(useSheets.getState(), A)).not.toBeNull();
    second();
    expect(selectSheetModel(useSheets.getState(), A)).toBeNull();
    fake.event('sheet.changed', { session: A, summary: summary(A, { seq: 3 }) });
    expect(fake.invoked('sheet.read')).toHaveLength(2);
    off();
  });

  it('takes the door’s move from the read an unchanged summary’s announcement starts', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    const unwatch = watchSheet(A);
    await fake.reply('sheet.read', { model: model(A, 1), door: { known: false } });
    fake.event('sheet.changed', { session: A, summary: summary(A) }); // the service's probe ended: the record as it was
    expect(useSheets.getState().summaries.get(A)).toEqual(summary(A));
    await fake.reply('sheet.read', { model: model(A, 1), door: { known: true, available: false, reason: 'No sminos is installed.' } });
    expect(useSheets.getState().door).toEqual({ known: true, available: false, reason: 'No sminos is installed.' });
    unwatch();
    off();
  });

  it('keeps the later read’s model when two reads of one session finish in the other order', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    const unwatch = watchSheet(A);
    fake.event('sheet.changed', { session: A, summary: summary(A, { seq: 2 }) });
    expect(fake.pending('sheet.read')).toBe(2);
    await fake.reply('sheet.read', { model: model(A, 2), door: KNOWN }, 1); // the later read lands first
    await fake.reply('sheet.read', { model: model(A, 1), door: KNOWN }); // then the earlier one
    expect(selectSheetModel(useSheets.getState(), A)?.seq).toBe(2);
    unwatch();
    off();
  });

  it('drops the model of a record that went', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    const unwatch = watchSheet(A);
    await fake.reply('sheet.read', { model: model(A, 1), door: KNOWN });
    fake.event('sheet.changed', { session: A, summary: null });
    await fake.reply('sheet.read', { model: null, door: KNOWN });
    expect(selectSheetModel(useSheets.getState(), A)).toBeNull();
    unwatch();
    off();
  });
});

// M4 (§F, §G): each session's memory of its sheet, the components' through `onMemory`'s updates, which apply to the
// memory as it stands at that moment; dropped with the session's record.
describe('the memory', () => {
  const draft = { revision: 1, picks: ['Earlier'], text: '', images: [] };

  it('is empty for a session it never saw, and holds an update applied to the memory as it stands', () => {
    expect(selectSheetMemory(useSheets.getState(), A)).toBe(EMPTY_MEMORY);
    updateSheetMemory(A, (current) => ({ ...current, drafts: new Map([['q1', draft]]) }));
    updateSheetMemory(A, (current) => ({ ...current, seen: new Map([['q1', 1]]) })); // a second update keeps the first's draft
    const memory = selectSheetMemory(useSheets.getState(), A);
    expect(memory.drafts.get('q1')).toEqual(draft);
    expect(memory.seen.get('q1')).toBe(1);
    expect(selectSheetMemory(useSheets.getState(), B)).toBe(EMPTY_MEMORY);
  });

  it('leaves the store as it was for an update that changes nothing', () => {
    const before = useSheets.getState();
    updateSheetMemory(A, (current) => current);
    expect(useSheets.getState()).toBe(before);
  });

  it('is dropped when the session’s record goes, and kept while it changes', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    updateSheetMemory(A, (current) => ({ ...current, drafts: new Map([['q1', draft]]) }));
    fake.event('sheet.changed', { session: A, summary: summary(A, { seq: 2 }) });
    expect(selectSheetMemory(useSheets.getState(), A).drafts.size).toBe(1);
    fake.event('sheet.changed', { session: A, summary: null });
    expect(selectSheetMemory(useSheets.getState(), A)).toBe(EMPTY_MEMORY);
    off();
  });

  // The question sheet's C6.2 (M2): main says another machine's sheets before this store keeps them per machine (M3), so
  // until then it takes nothing from them; the same engine session id on another machine is another sheet
  it('takes nothing from another machine’s `sheet.changed`, a summary or a null for a session this Mac holds', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    updateSheetMemory(A, (current) => ({ ...current, drafts: new Map([['q1', draft]]) }));
    const unwatch = watchSheet(A);
    await fake.reply('sheet.read', { model: model(A, 1), door: { known: false } });
    const before = useSheets.getState();
    fake.event('sheet.changed', { session: A, summary: summary(A, { seq: 9, queued: 2 }) }, OTHER_MACHINE);
    fake.event('sheet.changed', { session: B, summary: summary(B) }, OTHER_MACHINE);
    fake.event('sheet.changed', { session: A, summary: null }, OTHER_MACHINE);
    expect(useSheets.getState()).toBe(before);
    expect(useSheets.getState().summaries.get(A)?.seq).toBe(1);
    expect(selectSheetMemory(useSheets.getState(), A).drafts.get('q1')).toEqual(draft);
    expect(fake.invoked('sheet.read')).toHaveLength(1); // a watched session is not read again for another machine's word
    unwatch();
    off();
  });
});

// M4's review: what keeps a compact sheet in place once none of its questions waits
describe('a sheet that holds what the person did', () => {
  const appSessionId = at('app-held' as AppSessionId);
  const held = (extra: Partial<SheetSummary>, memory = EMPTY_MEMORY, holds: 'acted' | 'unsettled' = 'acted') => {
    useSheets.setState({ summaries: new Map([[A, summary(A, { appSessionId, open: 0, ...extra })]]), memories: new Map([[A, memory]]) });
    return selectSheetHeld(useSheets.getState(), appSessionId, holds);
  };
  const act = (state: 'sending' | 'queued' | 'accepted' | 'delivered' | 'closed', note: string | null) => ({ key: 'maws-1', kind: 'answer' as const, id: 'q1', draft: null, sentAt: 0, state, note });

  it('holds a queued answer, a queued dismissal, a Send in flight, an act sending, one accepted not yet delivered and one with a note; nothing else', () => {
    expect(held({ queued: 1 })).toBe(true);
    expect(held({ hidden: 1 })).toBe(true);
    expect(held({}, { ...EMPTY_MEMORY, sending: { attempt: 'a1', lines: [], state: 'sending', note: null } })).toBe(true);
    expect(held({}, { ...EMPTY_MEMORY, acts: [act('sending', null)] })).toBe(true);
    expect(held({}, { ...EMPTY_MEMORY, acts: [act('closed', 'q1 was already answered')] })).toBe(true);
    expect(held({}, { ...EMPTY_MEMORY, acts: [act('accepted', null)] }), 'its outcome pending, not delivered').toBe(true);
    expect(held({}, { ...EMPTY_MEMORY, acts: [act('queued', null)] })).toBe(false);
    expect(held({ open: 2 })).toBe(false); // waiting questions are attention's, not this
    expect(selectSheetHeld(useSheets.getState(), at('app-none' as AppSessionId)), 'a session with no record').toBe(false);
  });

  it('names the same sessions in one pass over the summaries', () => {
    const other = at('app-other' as AppSessionId);
    useSheets.setState({ summaries: new Map([[A, summary(A, { appSessionId, open: 0, queued: 1 })], [B, summary(B, { appSessionId: other, open: 1 })], [C, summary(C, { appSessionId: null, open: 0, queued: 1 })]]), memories: new Map() });
    expect(selectSheetsHeld(useSheets.getState())).toEqual(new Set([appSessionId]));
    expect(selectSheetsHeld(useSheets.getState(), 'unsettled')).toEqual(new Set());
  });

  // The composite's writer (2026-11-27): the channel's "Waiting on you" says what waits on the person, so there only a
  // Send still in the air or one whose note waits holds the card
  it('holds, for the channel, only a Send in flight, an act sending and one with a note', () => {
    const unsettled = (extra: Partial<SheetSummary>, memory = EMPTY_MEMORY) => held(extra, memory, 'unsettled');
    expect(unsettled({}, { ...EMPTY_MEMORY, sending: { attempt: 'a1', lines: [], state: 'failed', note: null } }), 'a Send that failed, held').toBe(true);
    expect(unsettled({}, { ...EMPTY_MEMORY, acts: [act('sending', null)] })).toBe(true);
    expect(unsettled({}, { ...EMPTY_MEMORY, acts: [act('closed', 'q1 was already answered')] })).toBe(true);
    expect(unsettled({ queued: 1 }), 'a queued answer').toBe(false);
    expect(unsettled({ hidden: 1 }), 'a queued dismissal').toBe(false);
    expect(unsettled({ pending: 1 }, { ...EMPTY_MEMORY, acts: [act('accepted', null)] }), 'accepted, not yet delivered').toBe(false);
    expect(unsettled({ queued: 1 }, { ...EMPTY_MEMORY, acts: [act('queued', null)] })).toBe(false);
  });
});

// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md §Q4, Z12 to Z14):
// another machine's sheets beside this Mac's, keyed by their address on that machine, read as pages of a view and one
// lookup. The fake stands for main: another machine's word arrives as that machine's `sheet.changed`, and every read of
// it is asked at that machine.
describe('another machine’s sheets', () => {
  const elsewhere = <T extends string>(id: T): T => addressOf(OTHER_MACHINE, id);
  const S = '5eed0000-0000-4000-8000-0000000000d4'; // a MAWS-run session's engine session on the other machine
  const T = '5eed0000-0000-4000-8000-0000000000e5'; // a terminal session's, whose row is its engine session id
  const V = '5eed0000-0000-4000-8000-0000000000f6';
  const KEY = elsewhere(S);
  const AT = '2026-11-30T09:00:00.000Z';
  const CUT = (n: number) => n.toString(16).padStart(32, '0');
  const question = (id: string, extra: Partial<SheetQuestion> = {}): SheetQuestion => ({
    id, revision: 1, asker: 'main', question: `Question ${id}?`, options: [{ label: 'Yes' }, { label: 'No' }], multiSelect: false, references: [], askedAt: AT, callId: 'toolu_remote', handle: id, ...extra,
  });
  const open = (id: string): SheetViewItem => ({ part: 'open', question: question(id) });
  const page = (session: string, items: SheetViewItem[], over: Partial<SheetViewPage> = {}): SheetViewPage => ({ v: 1, session, exists: true, seq: 1, cut: CUT(1), page: 0, pages: 1, items, door: NEUTRAL_DOOR, ...over });
  const answered = (receipt: string): SheetClosed => ({ how: 'answered', receipt, places: [1], at: AT, revision: 1, asker: 'main' });
  const nothingLarge = { keys: [] as string[], ids: [] as string[] };
  const draft = { revision: 1, picks: ['Yes'], text: '', images: [] };
  const sending = (key: string): SentAct => ({ key, kind: 'answer', id: 'q1', draft: null, sentAt: 0, state: 'sending', note: null });
  const ids = (key: string) => selectSheetModel(useSheets.getState(), key)?.open.map((q) => q.id) ?? null;

  // Connected, this Mac listed (empty), and the other machine serving with these summaries.
  async function serving(fake: FakeClient, ...summaries: SheetSummary[]) {
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [], door: { known: false } });
    listSheets(OTHER_MACHINE);
    await fake.reply('sheet.list', { sessions: summaries, door: NEUTRAL_DOOR });
    return off;
  }

  it('lists the machine at the machine, and reads a watched session’s view there, never its model', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S, { appSessionId: elsewhere('app-run') as AppSessionId }));
    expect(fake.machines('sheet.list')).toEqual([undefined, OTHER_MACHINE]);
    expect(selectSheetSummary(useSheets.getState(), KEY)?.appSessionId).toBe(elsewhere('app-run'));
    const unwatch = watchSheet(KEY);
    expect(fake.invoked('sheet.view')).toEqual([{ session: S, page: 0 }]);
    expect(fake.machines('sheet.view')).toEqual([OTHER_MACHINE]);
    await fake.reply('sheet.view', page(S, [open('q1'), open('q2')]));
    expect(ids(KEY)).toEqual(['q1', 'q2']);
    expect(fake.invoked('sheet.read')).toEqual([]);
    expect(fake.invoked('sheet.lookup')).toEqual([]); // no act and no named question: nothing to look up
    unwatch();
    off();
  });

  it('keeps each machine’s partition: one engine session id on two machines is two summaries, two models and two memories', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [summary(A)], door: { known: false } });
    listSheets(OTHER_MACHINE);
    await fake.reply('sheet.list', { sessions: [summary(A, { queued: 2 })], door: NEUTRAL_DOOR });
    const there = elsewhere(A);
    expect(sheetKey(OTHER_MACHINE, A, TEST_MACHINE)).toBe(there);
    expect(sheetKey(TEST_MACHINE, A, TEST_MACHINE)).toBe(A);
    expect(useSheets.getState().summaries.get(A)?.queued).toBe(0);
    expect(selectSheetSummary(useSheets.getState(), there)?.queued).toBe(2);
    updateSheetMemory(A, (current) => ({ ...current, drafts: new Map([['q1', draft]]) }));
    updateSheetMemory(there, (current) => ({ ...current, drafts: new Map([['q9', draft]]) }));
    const here = watchSheet(A);
    const away = watchSheet(there);
    await fake.reply('sheet.read', { model: model(A, 1), door: KNOWN });
    await fake.reply('sheet.view', page(A, [open('q9')]));
    expect(ids(A)).toEqual([]);
    expect(ids(there)).toEqual(['q9']);
    fake.event('sheet.changed', { session: A, summary: null }, OTHER_MACHINE); // the other machine's sheet goes
    expect(useSheets.getState().summaries.get(A)?.queued).toBe(0);
    expect(selectSheetMemory(useSheets.getState(), A).drafts.has('q1')).toBe(true);
    expect(ids(A)).toEqual([]);
    expect(selectSheetMemory(useSheets.getState(), there)).toBe(EMPTY_MEMORY);
    expect(selectSheetSummary(useSheets.getState(), there)).toBeNull();
    fake.event('sheet.changed', { session: A, summary: null }); // this Mac's goes: the other machine's partition holds none to lose
    expect(useSheets.getState().summaries.has(A)).toBe(false);
    expect(fake.invoked('sheet.read')).toHaveLength(2); // each read where its word came from
    expect(fake.invoked('sheet.view')).toHaveLength(2);
    here();
    away();
    off();
  });

  it('finds another machine’s sheet by its summary, a terminal session’s by its bare id, and one with no summary by its record’s engine session (Z13)', () => {
    const run = elsewhere('app-run') as AppSessionId;
    useSheets.setState({
      local: TEST_MACHINE,
      summaries: new Map([[A, summary(A, { appSessionId: at('app-local') as AppSessionId })]]),
      remote: new Map([[OTHER_MACHINE, new Map([[S, summary(S, { appSessionId: run })], [T, summary(T, { appSessionId: elsewhere('app-index') as AppSessionId })]])]]),
    });
    const state = useSheets.getState();
    const terminal = { terminal: true, engineSession: null };
    expect(selectSheetSession(state, run)).toBe(elsewhere(S));
    expect(selectSheetSession(state, elsewhere(T) as AppSessionId, terminal), 'a terminal session with a summary').toBe(elsewhere(T));
    expect(selectSheetSession(state, elsewhere(V) as AppSessionId, terminal), 'a terminal session with none').toBe(elsewhere(V));
    expect(selectSheetSession(state, elsewhere('app-cold') as AppSessionId, { terminal: false, engineSession: V }), 'by its record').toBe(elsewhere(V));
    expect(selectSheetSession(state, elsewhere('app-cold') as AppSessionId, { terminal: false, engineSession: null })).toBeNull();
    expect(selectSheetSession(state, elsewhere('app-cold') as AppSessionId)).toBeNull();
    // this Mac's sessions as before: by the summary alone
    expect(selectSheetSession(state, at('app-local') as AppSessionId)).toBe(A);
    expect(selectSheetSession(state, at(V) as AppSessionId, terminal)).toBeNull();
  });

  // The branch review: a terminal row that keeps another session's record finds it under that record's own key, which
  // the machine's changes name; and a conversation that moved keeps both of its records on that machine, ranked as here
  it('finds the record a terminal session keeps under the record’s own key, and keeps every record of a moved conversation', () => {
    const run = elsewhere('app-run') as AppSessionId;
    const state = {
      local: TEST_MACHINE,
      summaries: new Map<string, SheetSummary>(),
      remote: new Map([[OTHER_MACHINE, new Map([[S, summary(S, { appSessionId: elsewhere('app-index') as AppSessionId, keeper: T })], [V, summary(V, { appSessionId: run, moved: true })], [A, summary(A, { appSessionId: run })]])]]),
    };
    expect(selectSheetSession(state, elsewhere(T) as AppSessionId, { terminal: true, engineSession: null }), 'the record T keeps').toBe(elsewhere(S));
    expect(selectSheetSession(state, elsewhere('app-cold') as AppSessionId, { terminal: false, engineSession: T }), 'by its record’s engine session').toBe(elsewhere(S));
    expect(selectSheetSessions(state, run, { terminal: false, engineSession: A, chain: [V] }), 'the current engine session’s first').toEqual([elsewhere(A), elsewhere(V)]);
    expect(selectShownSheet(state, run, { terminal: false, engineSession: A, chain: [V] }, elsewhere(V)), 'the one an open names').toBe(elsewhere(V));
  });

  it('reads a session no summary was ever said for, its view and its lookup of the questions its watchers name', async () => {
    const fake = fakeClient();
    const off = await serving(fake);
    const key = selectSheetSession(useSheets.getState(), elsewhere(T) as AppSessionId, { terminal: true, engineSession: null })!;
    const sheet = watchSheet(key);
    const row = watchSheet(key, ['q1', 'q2']);
    await fake.reply('sheet.view', page(T, [])); // every question closed: a view with nothing open
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: T, ids: ['q1', 'q2'] }]);
    expect(fake.machines('sheet.lookup')).toEqual([OTHER_MACHINE]);
    await fake.reply('sheet.lookup', { seq: 4, sent: [], closed: { q1: answered('Yes'), q2: { how: 'withdrawn', at: AT, revision: 1, asker: 'main' } }, tooLarge: nothingLarge });
    const read = selectSheetModel(useSheets.getState(), key)!;
    expect(read.open).toEqual([]);
    expect(read.closed.q1).toMatchObject({ how: 'answered', receipt: 'Yes' });
    expect(read.closed.q2?.how).toBe('withdrawn');
    row();
    sheet();
    off();
  });

  it('holds no model until every page of a cut is held, keeping the memory meanwhile, and starts again from page 0 at a page of another cut', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    updateSheetMemory(KEY, (current) => ({ ...current, drafts: new Map([['q2', draft]]) }));
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')], { pages: 2 }));
    expect(useSheets.getState().models.has(KEY)).toBe(false); // a part of a view is never the whole
    expect(selectSheetMemory(useSheets.getState(), KEY).drafts.get('q2')).toEqual(draft);
    await fake.reply('sheet.view', page(S, [open('q2')], { page: 1, pages: 2 }));
    expect(ids(KEY)).toEqual(['q1', 'q2']);
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    await fake.reply('sheet.view', page(S, [open('q1')], { cut: CUT(2), pages: 2 }));
    await fake.reply('sheet.view', page(S, [open('q3')], { cut: CUT(3), page: 1, pages: 2 })); // the sheet moved between the pages
    await fake.reply('sheet.view', page(S, [open('q1')], { cut: CUT(3), pages: 2 }));
    await fake.reply('sheet.view', page(S, [open('q3')], { cut: CUT(3), page: 1, pages: 2 }));
    expect(fake.invoked('sheet.view').map((input) => (input as { page: number }).page)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(ids(KEY)).toEqual(['q1', 'q3']);
    unwatch();
    off();
  });

  it('leaves what is shown when a read never holds a whole cut, after its restarts', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    for (let n = 0; n <= SHEET_READ_RESTARTS; n += 1) {
      await fake.reply('sheet.view', page(S, [open('q2')], { cut: CUT(10 + n), pages: 2 }));
      await fake.reply('sheet.view', page(S, [open('q3')], { cut: CUT(20 + n), page: 1, pages: 2 }));
    }
    expect(fake.pending('sheet.view')).toBe(0); // it gave up: the next change reads again
    expect(fake.invoked('sheet.view')).toHaveLength(1 + 2 * (SHEET_READ_RESTARTS + 1));
    expect(ids(KEY)).toEqual(['q1']);
    unwatch();
    off();
  });

  it('looks up the memory’s acts and its held Send, and the named questions the view lists nowhere, in chunks of the wire’s bound; a name answered too large is not asked again', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const acts = Array.from({ length: SHEET_LOOKUP_MAX + 1 }, (_, n) => sending(`maws-key-${n}`));
    updateSheetMemory(KEY, (current) => ({ ...current, acts, sending: { attempt: 'a1', lines: [{ key: 'maws-held-1', kind: 'dismiss', id: 'q1' } as never], state: 'failed', note: null } }));
    const sheet = watchSheet(KEY);
    const row = watchSheet(KEY, ['q1', 'q5', 'q7']);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    const keys = [...acts.map((act) => act.key), 'maws-held-1'];
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, keys: keys.slice(0, SHEET_LOOKUP_MAX), ids: ['q5', 'q7'] }]); // one chunk at a time
    const accepted: SheetSent = { key: 'maws-key-0', state: 'accepted', verdict: 'applied', kind: 'answer', at: AT, id: 'q1' };
    await fake.reply('sheet.lookup', { seq: 2, sent: [accepted], closed: { q5: answered('No') }, tooLarge: { keys: ['maws-key-1'], ids: ['q7'] } });
    expect(fake.invoked('sheet.lookup')[1]).toEqual({ session: S, keys: keys.slice(SHEET_LOOKUP_MAX) });
    expect(useSheets.getState().models.has(KEY)).toBe(false); // the read is whole only with every chunk
    await fake.reply('sheet.lookup', { seq: 2, sent: [], closed: {}, tooLarge: nothingLarge });
    const read = selectSheetModel(useSheets.getState(), KEY)!;
    expect(read.closed.q5).toMatchObject({ receipt: 'No' });
    expect(useSheets.getState().views.get(KEY)?.closedTooLarge).toEqual(new Set(['q7']));
    // the act the lookup says was accepted is retired by reconcile: no longer sending
    updateSheetMemory(KEY, (current) => reconcile(current, read));
    expect(selectSheetMemory(useSheets.getState(), KEY).acts.find((act) => act.key === 'maws-key-0')?.state).toBe('accepted');
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 3 }) }, OTHER_MACHINE);
    await fake.reply('sheet.view', page(S, [open('q1')], { cut: CUT(2) }));
    const again = fake.invoked('sheet.lookup').slice(2) as { keys?: string[]; ids?: string[] }[];
    expect(again.flatMap((input) => input.keys ?? [])).not.toContain('maws-key-1');
    expect(again.flatMap((input) => input.ids ?? [])).toEqual([]); // q5 is closed, q7 too large: final
    row();
    sheet();
    off();
  });

  it('asks a lookup alone, and no view, for an id a watcher names that no lookup asked yet', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const sheet = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    const row = watchSheet(KEY, ['q1', 'q4']); // q1 is listed: only q4 is looked up
    expect(fake.invoked('sheet.view')).toHaveLength(1);
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, ids: ['q4'] }]);
    await fake.reply('sheet.lookup', { seq: 1, sent: [], closed: { q4: answered('Later') }, tooLarge: nothingLarge });
    expect(selectSheetModel(useSheets.getState(), KEY)?.closed.q4).toMatchObject({ receipt: 'Later' });
    expect(ids(KEY)).toEqual(['q1']);
    const second = watchSheet(KEY, ['q4']); // asked already
    expect(fake.invoked('sheet.lookup')).toHaveLength(1);
    second();
    row();
    sheet();
    off();
  });

  it('reads a watched session again at its change, moves an unwatched one’s summary alone, and lays the changes heard while a list is out over it', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S), summary(T));
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    fake.event('sheet.changed', { session: T, summary: summary(T, { open: 3 }) }, OTHER_MACHINE);
    expect(selectSheetSummary(useSheets.getState(), elsewhere(T))?.open).toBe(3);
    expect(fake.invoked('sheet.view')).toHaveLength(1);
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    expect(fake.invoked('sheet.view')).toHaveLength(2);
    await fake.reply('sheet.view', page(S, [open('q1'), open('q2')], { cut: CUT(2) }));
    listSheets(OTHER_MACHINE); // a new generation of its link
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 9 }) }, OTHER_MACHINE); // raced the list
    await fake.reply('sheet.view', page(S, [open('q1'), open('q2')], { cut: CUT(2) })); // the change's own read
    await fake.reply('sheet.list', { sessions: [summary(S, { seq: 3 })], door: NEUTRAL_DOOR });
    expect(selectSheetSummary(useSheets.getState(), KEY)?.seq).toBe(9);
    expect(selectSheetSummary(useSheets.getState(), elsewhere(T))).toBeNull();
    expect(fake.invoked('sheet.view')).toHaveLength(4); // and the watched session is read again after the list
    unwatch();
    off();
  });

  it('drops a machine forgotten whole, its summaries, models and memories, and lands no read of it asked before', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    updateSheetMemory(KEY, (current) => ({ ...current, drafts: new Map([['q1', draft]]) }));
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    forgetSheets(OTHER_MACHINE);
    expect(useSheets.getState().remote.has(OTHER_MACHINE)).toBe(false);
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull(); // drawn as no sheet
    expect(useSheets.getState().models.has(KEY)).toBe(true);
    expect(selectSheetMemory(useSheets.getState(), KEY)).toBe(EMPTY_MEMORY);
    await fake.reply('sheet.view', page(S, [open('q1'), open('q2')], { cut: CUT(2) })); // asked before: lands nowhere
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 3 }) }, OTHER_MACHINE); // a word main had out: asked nothing
    expect(selectSheetSummary(useSheets.getState(), KEY)).toBeNull();
    expect(fake.invoked('sheet.view')).toHaveLength(2);
    unwatch();
    off();
  });

  it('asks a machine never listed as serving nothing, and draws its watched session as no sheet', async () => {
    const fake = fakeClient();
    const off = connectSheets(fake.client);
    await fake.reply('sheet.list', { sessions: [], door: { known: false } });
    const unwatch = watchSheet(KEY, ['q1']);
    expect(fake.invoked('sheet.view')).toEqual([]);
    expect(fake.invoked('sheet.lookup')).toEqual([]);
    expect(fake.machines('sheet.list')).toEqual([undefined]);
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    fake.event('sheet.changed', { session: S, summary: summary(S) }, OTHER_MACHINE);
    expect(useSheets.getState().remote.size).toBe(0);
    unwatch();
    off();
  });

  it('drops one session said null while another of the machine stands; the read it had out lands nowhere, and the fresh read’s refusal leaves no sheet', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S), summary(T));
    const other = elsewhere(T);
    updateSheetMemory(KEY, (current) => ({ ...current, drafts: new Map([['q1', draft]]) }));
    updateSheetMemory(other, (current) => ({ ...current, drafts: new Map([['q2', draft]]) }));
    const first = watchSheet(KEY);
    const second = watchSheet(other);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    await fake.reply('sheet.view', page(T, [open('q2')]));
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE); // a read goes out
    fake.event('sheet.changed', { session: S, summary: null }, OTHER_MACHINE); // its share was removed
    expect(useSheets.getState().models.has(KEY)).toBe(false);
    expect(useSheets.getState().views.has(KEY)).toBe(false);
    expect(selectSheetMemory(useSheets.getState(), KEY)).toBe(EMPTY_MEMORY);
    await fake.reply('sheet.view', page(S, [open('q1')], { cut: CUT(2) })); // asked before the null
    expect(useSheets.getState().models.has(KEY)).toBe(false);
    await fake.fail('sheet.view', 'sheet.view: refused grade by machine Studio', 'internal', { refusal: 'grade' }); // the fresh read
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    expect(ids(other)).toEqual(['q2']);
    expect(selectSheetMemory(useSheets.getState(), other).drafts.get('q2')).toEqual(draft);
    first();
    second();
    off();
    warn.mockRestore();
  });

  it('reads a drained sheet afresh after its null, its row’s closings from the fresh lookup', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const sheet = watchSheet(KEY);
    const row = watchSheet(KEY, ['q1']);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    fake.event('sheet.changed', { session: S, summary: null }, OTHER_MACHINE); // the next snapshot no longer names it: drained
    await fake.reply('sheet.view', page(S, [], { cut: CUT(2) }));
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, ids: ['q1'] }]);
    await fake.reply('sheet.lookup', { seq: 2, sent: [], closed: { q1: answered('Yes') }, tooLarge: nothingLarge });
    expect(selectSheetModel(useSheets.getState(), KEY)?.closed.q1).toMatchObject({ receipt: 'Yes' });
    row();
    sheet();
    off();
  });

  it('keeps what is shown when a read fails for want of an answer, and holds no sheet for a view that says none exists', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    await fake.fail('sheet.view', 'sheet.view: machine Studio is not reachable', 'host_unavailable');
    expect(ids(KEY)).toEqual(['q1']);
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 3 }) }, OTHER_MACHINE);
    await fake.reply('sheet.view', page(S, [], { exists: false, seq: 0 }));
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    expect(useSheets.getState().models.has(KEY)).toBe(true);
    unwatch();
    off();
    warn.mockRestore();
  });

  it('takes the view’s stubs and its door into the session’s view', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const unwatch = watchSheet(KEY);
    const stub: SheetViewItem = { part: 'stub', of: 'open', id: 'q1', revision: 1, handle: 'q1', header: 'Imported', asker: 'main', askedAt: AT, callId: 'toolu_remote', multiSelect: false };
    const door = { known: true, available: false, reason: 'No sminos is installed.' } as const;
    await fake.reply('sheet.view', page(S, [stub, open('q2')], { door }));
    expect(ids(KEY)).toEqual(['q1', 'q2']);
    expect(useSheets.getState().views.get(KEY)?.tooLarge.questions).toEqual(new Set(['q1']));
    expect(useSheets.getState().views.get(KEY)?.door).toEqual(door);
    expect(useSheets.getState().door).toEqual({ known: false }); // this Mac's door is not the other machine's
    unwatch();
    off();
  });

  // fix round 1 (the task review): a row mounted while the first lookup is out, a refused lookup, a read outdated between chunks
  it('looks up the ids of a row mounted while the first lookup was out, once that read lands, with no second view read', async () => {
    const fake = fakeClient();
    const off = await serving(fake);
    const sheet = watchSheet(KEY);
    const first = watchSheet(KEY, ['q1']);
    await fake.reply('sheet.view', page(S, []));
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, ids: ['q1'] }]);
    const second = watchSheet(KEY, ['q2']); // a second row mounts while the lookup is out
    expect(fake.invoked('sheet.lookup')).toHaveLength(1);
    await fake.reply('sheet.lookup', { seq: 1, sent: [], closed: { q1: answered('Yes') }, tooLarge: nothingLarge });
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, ids: ['q1'] }, { session: S, ids: ['q2'] }]);
    await fake.reply('sheet.lookup', { seq: 1, sent: [], closed: { q2: answered('No') }, tooLarge: nothingLarge });
    const read = selectSheetModel(useSheets.getState(), KEY)!;
    expect([read.closed.q1, read.closed.q2].map((closed) => (closed?.how === 'answered' ? closed.receipt : null))).toEqual(['Yes', 'No']);
    expect(fake.invoked('sheet.view')).toHaveLength(1);
    second();
    first();
    sheet();
    off();
  });

  it('draws no sheet when the machine refuses the lookup after the view, and keeps what is shown when the lookup cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    updateSheetMemory(KEY, (current) => ({ ...current, acts: [sending('maws-key-0')] }));
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    await fake.reply('sheet.lookup', { seq: 1, sent: [], closed: {}, tooLarge: nothingLarge });
    expect(ids(KEY)).toEqual(['q1']);
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    await fake.reply('sheet.view', page(S, [open('q1'), open('q2')], { cut: CUT(2) }));
    await fake.fail('sheet.lookup', 'sheet.lookup: machine Studio is not reachable', 'host_unavailable'); // no answer: the view stands
    expect(ids(KEY)).toEqual(['q1', 'q2']);
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 3 }) }, OTHER_MACHINE);
    await fake.reply('sheet.view', page(S, [open('q1'), open('q2')], { cut: CUT(3) }));
    await fake.fail('sheet.lookup', 'sheet.lookup: refused grade by machine Studio', 'internal', { refusal: 'grade' });
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    expect(useSheets.getState().models.has(KEY)).toBe(true);
    expect(useSheets.getState().views.has(KEY)).toBe(false);
    unwatch();
    off();
    warn.mockRestore();
  });

  it('draws no sheet when a lookup alone is refused, its old receipts with it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const sheet = watchSheet(KEY);
    const row = watchSheet(KEY, ['q4']);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    await fake.reply('sheet.lookup', { seq: 1, sent: [], closed: { q4: answered('Yes') }, tooLarge: nothingLarge });
    const more = watchSheet(KEY, ['q5']);
    await fake.fail('sheet.lookup', 'sheet.lookup: refused grade by machine Studio', 'internal', { refusal: 'grade' });
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    more();
    row();
    sheet();
    off();
    warn.mockRestore();
  });

  it('asks no further chunk of a read outdated by a null for its session, or by its machine forgotten', async () => {
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const acts = Array.from({ length: SHEET_LOOKUP_MAX + 1 }, (_, n) => sending(`maws-key-${n}`));
    updateSheetMemory(KEY, (current) => ({ ...current, acts }));
    const unwatch = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    expect(fake.invoked('sheet.lookup')).toHaveLength(1);
    fake.event('sheet.changed', { session: S, summary: null }, OTHER_MACHINE); // its memory goes: the fresh read asks no keys
    await fake.reply('sheet.lookup', { seq: 1, sent: [], closed: {}, tooLarge: nothingLarge });
    expect(fake.invoked('sheet.lookup')).toHaveLength(1); // the outdated read stopped before its second chunk
    updateSheetMemory(KEY, (current) => ({ ...current, acts }));
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    await fake.reply('sheet.view', page(S, [open('q1')], { cut: CUT(2) })); // the read after the null
    await fake.reply('sheet.view', page(S, [open('q1')], { cut: CUT(2) })); // the change's
    const before = fake.invoked('sheet.lookup').length;
    forgetSheets(OTHER_MACHINE);
    await fake.reply('sheet.lookup', { seq: 2, sent: [], closed: {}, tooLarge: nothingLarge });
    expect(fake.invoked('sheet.lookup')).toHaveLength(before);
    unwatch();
    off();
  });

  // fix round 2: a refusal accepted fences the reads asked before it, as a null does
  it('lands no older read after a refused lookup alone, though that read’s own lookup then fails for want of an answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    updateSheetMemory(KEY, (current) => ({ ...current, acts: [sending('maws-key-0')] }));
    const sheet = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    await fake.reply('sheet.lookup', { seq: 1, sent: [], closed: {}, tooLarge: nothingLarge });
    const row = watchSheet(KEY, ['q9']); // a lookup alone goes out
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    await fake.reply('sheet.view', page(S, [open('q1'), open('q2')], { cut: CUT(2) })); // the full read now waits on its lookup
    expect(fake.pending('sheet.lookup')).toBe(2);
    await fake.fail('sheet.lookup', 'sheet.lookup: refused grade by machine Studio', 'internal', { refusal: 'grade' }); // the lookup alone
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    await fake.fail('sheet.lookup', 'sheet.lookup: machine Studio is not reachable', 'host_unavailable'); // the full read's
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    expect(useSheets.getState().views.has(KEY)).toBe(false);
    row();
    sheet();
    off();
    warn.mockRestore();
  });

  // The branch review: a read that fails in transport is tried again while its sheet is watched and its machine serves,
  // since nothing else may tell the window to (a reconnect within the link's grace says nothing, and a sheet with no
  // summary hears no change)
  const unreachable = (fake: FakeClient, name: 'sheet.view' | 'sheet.lookup') => void fake.fail(name, `${name}: machine Studio is not reachable`, 'host_unavailable');

  it('reads a watched sheet with no summary again after a backoff when its view fails in transport, the wait doubling, and draws its receipts', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake);
    const key = elsewhere(T);
    const sheet = watchSheet(key);
    const row = watchSheet(key, ['q1']);
    vi.useFakeTimers();
    unreachable(fake, 'sheet.view');
    await vi.advanceTimersByTimeAsync(SHEET_RETRY_MS.first - 1);
    expect(fake.invoked('sheet.view')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.invoked('sheet.view')).toHaveLength(2);
    unreachable(fake, 'sheet.view'); // still down: the next try waits twice as long
    await vi.advanceTimersByTimeAsync(2 * SHEET_RETRY_MS.first - 1);
    expect(fake.invoked('sheet.view')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.invoked('sheet.view')).toEqual([{ session: T, page: 0 }, { session: T, page: 0 }, { session: T, page: 0 }]);
    void fake.reply('sheet.view', page(T, [])); // back: every question closed
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: T, ids: ['q1'] }]);
    void fake.reply('sheet.lookup', { seq: 2, sent: [], closed: { q1: answered('Yes') }, tooLarge: nothingLarge });
    await vi.advanceTimersByTimeAsync(0);
    expect(selectSheetModel(useSheets.getState(), key)?.closed.q1).toMatchObject({ receipt: 'Yes' });
    await vi.advanceTimersByTimeAsync(2 * SHEET_RETRY_MS.max); // a read that landed tries nothing more
    expect(fake.invoked('sheet.view')).toHaveLength(3);
    row();
    sheet();
    off();
    warn.mockRestore();
  });

  it('asks again a lookup that failed in transport: at the row’s next mount, and in the read the backoff makes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const sheet = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    const row = watchSheet(KEY, ['q4']);
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, ids: ['q4'] }]);
    vi.useFakeTimers();
    unreachable(fake, 'sheet.lookup');
    await vi.advanceTimersByTimeAsync(0);
    row();
    const again = watchSheet(KEY, ['q4']); // the row mounted again
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, ids: ['q4'] }, { session: S, ids: ['q4'] }]);
    unreachable(fake, 'sheet.lookup');
    await vi.advanceTimersByTimeAsync(SHEET_RETRY_MS.first);
    expect(fake.invoked('sheet.view')).toHaveLength(2);
    void fake.reply('sheet.view', page(S, [open('q1')]));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.invoked('sheet.lookup')).toHaveLength(3);
    expect(fake.invoked('sheet.lookup')[2]).toEqual({ session: S, ids: ['q4'] });
    void fake.reply('sheet.lookup', { seq: 1, sent: [], closed: { q4: answered('Later') }, tooLarge: nothingLarge });
    await vi.advanceTimersByTimeAsync(0);
    expect(selectSheetModel(useSheets.getState(), KEY)?.closed.q4).toMatchObject({ receipt: 'Later' });
    again();
    sheet();
    off();
    warn.mockRestore();
  });

  // fix round 2 (the confirmation): only a failure to reach the machine is tried again, and no id the lookup's schema
  // rejects is asked (a transcript's parser takes ids such as `q0`)
  it('asks no id the lookup’s schema rejects: a row naming q0 beside q1 draws q1’s receipt, and q0 is never asked', async () => {
    const fake = fakeClient();
    const off = await serving(fake);
    const key = elsewhere(T);
    const sheet = watchSheet(key);
    const row = watchSheet(key, ['q0', 'q1', 'q01']);
    await fake.reply('sheet.view', page(T, []));
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: T, ids: ['q1'] }]);
    await fake.reply('sheet.lookup', { seq: 2, sent: [], closed: { q1: answered('Yes') }, tooLarge: nothingLarge });
    const read = selectSheetModel(useSheets.getState(), key)!;
    expect(read.closed.q1).toMatchObject({ receipt: 'Yes' });
    expect(read.closed.q0).toBeUndefined();
    const more = watchSheet(key, ['q0']); // a lookup alone asks it neither
    expect(fake.invoked('sheet.lookup')).toHaveLength(1);
    more();
    row();
    sheet();
    off();
  });

  it('tries a read that fails `invalid_input` or `internal` without a refusal nothing again, keeping what is shown; a `timeout` it does', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    const sheet = watchSheet(KEY);
    await fake.reply('sheet.view', page(S, [open('q1')]));
    const row = watchSheet(KEY, ['q4']);
    vi.useFakeTimers();
    void fake.fail('sheet.lookup', 'sheet.lookup: invalid input', 'invalid_input');
    await vi.advanceTimersByTimeAsync(2 * SHEET_RETRY_MS.max);
    expect(fake.invoked('sheet.view')).toHaveLength(1);
    expect(ids(KEY)).toEqual(['q1']);
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 2 }) }, OTHER_MACHINE);
    void fake.fail('sheet.view', 'sheet.view: invalid output', 'internal');
    await vi.advanceTimersByTimeAsync(2 * SHEET_RETRY_MS.max);
    expect(fake.invoked('sheet.view')).toHaveLength(2);
    expect(ids(KEY)).toEqual(['q1']);
    fake.event('sheet.changed', { session: S, summary: summary(S, { seq: 3 }) }, OTHER_MACHINE);
    void fake.fail('sheet.view', 'sheet.view: machine Studio did not answer in time', 'timeout');
    await vi.advanceTimersByTimeAsync(SHEET_RETRY_MS.first);
    expect(fake.invoked('sheet.view')).toHaveLength(4);
    row();
    sheet();
    off();
    warn.mockRestore();
  });

  it('tries nothing again after a refusal, the last unwatch or the machine forgotten', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    const off = await serving(fake, summary(S));
    vi.useFakeTimers();
    let unwatch = watchSheet(KEY);
    unreachable(fake, 'sheet.view');
    await vi.advanceTimersByTimeAsync(0);
    unwatch();
    await vi.advanceTimersByTimeAsync(2 * SHEET_RETRY_MS.max);
    expect(fake.invoked('sheet.view')).toHaveLength(1);
    unwatch = watchSheet(KEY);
    unreachable(fake, 'sheet.view');
    await vi.advanceTimersByTimeAsync(SHEET_RETRY_MS.first);
    expect(fake.invoked('sheet.view')).toHaveLength(3);
    void fake.fail('sheet.view', 'sheet.view: refused grade by machine Studio', 'internal', { refusal: 'grade' });
    await vi.advanceTimersByTimeAsync(2 * SHEET_RETRY_MS.max);
    expect(selectSheetModel(useSheets.getState(), KEY)).toBeNull();
    expect(fake.invoked('sheet.view')).toHaveLength(3);
    unwatch();
    unwatch = watchSheet(KEY);
    unreachable(fake, 'sheet.view');
    await vi.advanceTimersByTimeAsync(0);
    forgetSheets(OTHER_MACHINE);
    await vi.advanceTimersByTimeAsync(2 * SHEET_RETRY_MS.max);
    expect(fake.invoked('sheet.view')).toHaveLength(4);
    unwatch();
    off();
    warn.mockRestore();
  });
});
