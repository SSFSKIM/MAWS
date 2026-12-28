import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../graph/attention';
import type { HeldState, PersonFacts } from './facts';
import { ANSWER_MS, coversOf, isAway, owesReminder, placeInputOf, placeOf, QUIET_MS, waitsOf, type PlaceInput, type PlaceSources } from './place';
import { COVERS_NOTHING, type Triage } from './state';

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const HOUR = 3_600_000;
const t = (hours: number) => new Date(NOW + hours * HOUR).toISOString(); // hours from now

const input = (over: Partial<PlaceInput> = {}): PlaceInput => ({
  archived: false, pinned: false, waits: [], errorAt: null, addressedAt: null, promptAt: t(-10), lookAt: t(-10), running: false, activeAt: NOW - HOUR, triage: null, ...over,
});
const triage = (state: Triage['state'], over: Partial<Triage> = {}): Triage => ({ state, until: null, at: t(-1), covers: COVERS_NOTHING, ...over });
const place = (over: Partial<PlaceInput>, now = NOW) => placeOf(input(over), now).place;
const question = { id: 'q1', at: t(-2) };

describe('where a session is listed', () => {
  it.each<[string, Partial<PlaceInput>, string]>([
    // 1
    ['archived, whatever else holds', { archived: true, waits: [question] }, 'none'],
    // 2
    ['snoozed until later', { triage: triage('snoozed', { until: t(1) }) }, 'snoozed'],
    ['snoozed until woken', { triage: triage('snoozed') }, 'snoozed'],
    ['snoozed, and its turn finished', { triage: triage('snoozed', { until: t(1) }), addressedAt: t(-0.5) }, 'snoozed'],
    ['snoozed with the question open', { triage: triage('snoozed', { covers: { ...COVERS_NOTHING, waits: ['q1'] } }), waits: [question] }, 'snoozed'],
    ['snoozed, then a permission opened beside that question', { triage: triage('snoozed', { covers: { ...COVERS_NOTHING, waits: ['q1'] } }), waits: [question, { id: 'p1', at: t(-3) }] }, 'attention'],
    ['snoozed, then a turn failed', { triage: triage('snoozed'), errorAt: t(-0.5) }, 'attention'],
    ['snoozed with the failure standing', { triage: triage('snoozed', { covers: { ...COVERS_NOTHING, errorAt: t(-2) } }), errorAt: t(-2) }, 'snoozed'],
    ['snoozed with a failure the file times a moment later', { triage: triage('snoozed', { covers: { ...COVERS_NOTHING, errorAt: t(-2) } }), errorAt: t(-1.999) }, 'snoozed'],
    ['snoozed with a failure nobody knew of then', { triage: triage('snoozed'), errorAt: t(-2) }, 'attention'],
    ['snoozed, then prompted', { triage: triage('snoozed', { until: t(1) }), promptAt: t(-0.5) }, 'working'],
    // 3
    ['completed', { triage: triage('completed'), addressedAt: t(-2) }, 'completed'],
    ['completed, then answered', { triage: triage('completed'), addressedAt: t(-0.5) }, 'attention'],
    ['completed on an older screen than the message', { triage: triage('completed', { covers: { ...COVERS_NOTHING, addressedAt: t(-5) } }), addressedAt: t(-1.5) }, 'attention'],
    ['completed, then prompted', { triage: triage('completed'), promptAt: t(-0.5) }, 'working'],
    ['completed, then a task came due', { triage: triage('completed', { covers: { ...COVERS_NOTHING, waits: ['board:t7@a'] } }), waits: [{ id: 'board:t7@b', at: t(-90) }] }, 'attention'],
    // 4
    ['blocked for a week', { waits: [{ id: 'q1', at: t(-168) }], activeAt: NOW - 168 * HOUR }, 'attention'],
    ['failed, read, and followed by nothing of the person', { errorAt: t(-5), lookAt: t(-1) }, 'attention'],
    ['blocked, though moved to Working', { waits: [question], triage: triage('open', { covers: { ...COVERS_NOTHING, waits: ['q1'] } }) }, 'attention'],
    // 5
    ['quiet for three days', { activeAt: NOW - QUIET_MS, promptAt: null }, 'snoozed'],
    ['quiet with an unread message', { activeAt: NOW - QUIET_MS, promptAt: null, addressedAt: t(-72), lookAt: null }, 'snoozed'],
    ['pinned and old', { activeAt: NOW - QUIET_MS, promptAt: null, pinned: true }, 'working'],
    ['old, and not known to rest', { activeAt: NOW - QUIET_MS, promptAt: null, running: null }, 'working'],
    ['old and running', { activeAt: NOW - QUIET_MS, promptAt: null, running: true }, 'working'],
    ['of an activity nobody knows', { activeAt: null, promptAt: null }, 'working'],
    ['quiet, then woken by hand', { activeAt: NOW - 2 * QUIET_MS, promptAt: null, triage: triage('open') }, 'working'],
    ['old, its reminder come', { activeAt: NOW - 2 * QUIET_MS, promptAt: null, triage: triage('snoozed', { at: t(-100), until: t(-1) }) }, 'attention'],
    // 6
    ['answered since the last look', { addressedAt: t(-1) }, 'attention'],
    ['answered, then read', { addressedAt: t(-1), lookAt: t(-0.5) }, 'working'],
    ['answered, then prompted again', { addressedAt: t(-1), promptAt: t(-0.5) }, 'working'],
    ['a snooze that ran out on a message long read', { triage: triage('snoozed', { at: t(-5), until: t(-1) }), addressedAt: t(-9), lookAt: t(-6) }, 'attention'],
    ['a snooze that ran out, then looked at', { triage: triage('snoozed', { at: t(-5), until: t(-1) }), lookAt: t(-0.5) }, 'working'],
    ['a snooze the person ended by a prompt, its time past', { triage: triage('snoozed', { at: t(-5), until: t(-1) }), promptAt: t(-4), lookAt: t(-4) }, 'working'],
    ['unread, moved to Working', { addressedAt: t(-2), triage: triage('open', { covers: { ...COVERS_NOTHING, addressedAt: t(-2) } }) }, 'working'],
    ['moved to Working, then answered again', { addressedAt: t(-0.5), triage: triage('open', { covers: { ...COVERS_NOTHING, addressedAt: t(-2) } }) }, 'attention'],
    ['woken by hand with a message unread', { addressedAt: t(-2), triage: triage('open') }, 'attention'],
    // 7
    ['a turn someone else started ended', {}, 'working'],
    ['an act undone', { triage: triage('none'), addressedAt: t(-2) }, 'attention'],
  ])('%s', (_, over, expected) => expect(place(over)).toBe(expected));

  it('returns a session at the end of its snooze, and says when that is', () => {
    const snoozed = input({ triage: triage('snoozed', { until: t(1) }) });
    expect(placeOf(snoozed, NOW)).toMatchObject({ place: 'snoozed', quiet: false, wakesAt: NOW + HOUR, changesAt: NOW + HOUR });
    expect(placeOf(snoozed, NOW + HOUR)).toMatchObject({ place: 'attention', why: 'reminder', since: NOW + HOUR });
  });

  it('says when silence alone will move it', () => {
    const resting = input({ activeAt: NOW - HOUR, addressedAt: t(-1) });
    const { changesAt } = placeOf(resting, NOW);
    expect(changesAt).toBe(NOW - HOUR + QUIET_MS);
    expect(placeOf(resting, changesAt!)).toMatchObject({ place: 'snoozed', quiet: true, why: null });
    expect(placeOf(input({ running: true }), NOW).changesAt).toBeNull();
  });

  it('dates a block from its longest wait', () => {
    expect(placeOf(input({ waits: [question, { id: 'p1', at: t(-6) }] }), NOW)).toMatchObject({ why: 'blocked', since: NOW - 6 * HOUR });
    expect(placeOf(input({ waits: [{ id: 'held:x', at: '' }] }), NOW)).toMatchObject({ why: 'blocked', since: null });
  });

  it('keeps the session on screen where it is until another is shown', () => {
    const shown = { at: NOW - 0.2 * HOUR, lookAt: t(-10), addressedAt: t(-1) };
    const opened = { addressedAt: t(-1), lookAt: t(-0.2) }; // unread, opened just now, which moved the look
    expect(place({ ...opened, shown })).toBe('attention');
    expect(place(opened)).toBe('working'); // left
    expect(place({ addressedAt: t(-0.1), lookAt: t(-0.1), shown })).toBe('attention'); // a second message
    expect(place({ addressedAt: t(-0.1), lookAt: t(-0.1), shown: { ...shown, addressedAt: null } })).toBe('working'); // it answers under the eyes
    expect(place({ ...opened, promptAt: t(-0.05), shown })).toBe('working'); // the person's own act moves it at once
    expect(place({ ...opened, triage: triage('completed', { at: t(-0.05), covers: { ...COVERS_NOTHING, addressedAt: t(-1) } }), shown })).toBe('completed');
  });
});

describe('what an act covers', () => {
  it('holds for all of what was there, and for nothing after', () => {
    const before = input({ waits: [question], errorAt: t(-3), addressedAt: t(-2) });
    for (const state of ['snoozed', 'completed'] as const) {
      const put = { ...before, triage: triage(state, { covers: coversOf(before) }) };
      expect(placeOf(put, NOW).place).toBe(state);
      expect(placeOf({ ...put, waits: [question, { id: 'q2', at: t(-0.1) }] }, NOW).place).toBe('attention');
    }
  });
});

describe('a session put away', () => {
  const person = (promptAt: string) => ({ promptAt }) as PersonFacts;
  it('is away until its time, or a word of the person’s', () => {
    expect(isAway(triage('completed'), person(t(-2)), NOW)).toBe(true);
    expect(isAway(triage('completed'), { ...person(t(-2)), addressed: { at: t(-0.5), uuid: 'm' as never } }, NOW)).toBe(false);
    expect(isAway(triage('snoozed', { until: t(1) }), undefined, NOW)).toBe(true);
    expect(isAway(triage('snoozed', { until: t(1) }), undefined, NOW + HOUR)).toBe(false);
    expect(isAway(triage('completed'), person(t(-0.5)), NOW)).toBe(false);
    expect(isAway(triage('open'), undefined, NOW)).toBe(false);
    expect(isAway(null, undefined, NOW)).toBe(false);
  });

  it('is owed its reminder until the person has seen it', () => {
    const owes = (over: Partial<PlaceInput>) => owesReminder(input({ promptAt: null, lookAt: t(-200), ...over }), NOW);
    expect(owes({ triage: triage('snoozed') })).toBe(true);
    expect(owes({ triage: triage('snoozed', { until: t(20) }) })).toBe(true);
    expect(owes({ triage: triage('snoozed', { at: t(-190), until: t(-100) }) })).toBe(true); // quiet since, and never seen
    expect(owes({ triage: triage('snoozed', { at: t(-190), until: t(-100) }), lookAt: t(-90) })).toBe(false);
    expect(owes({ triage: triage('snoozed', { at: t(-190) }), promptAt: t(-150) })).toBe(false);
    expect(owes({ triage: triage('completed') })).toBe(false);
  });
});

describe('the input of a session’s readers', () => {
  const person = (over: Partial<PersonFacts> = {}): PersonFacts => ({ v: 1, promptAt: t(-10), presentAt: null, addressed: null, error: null, unsure: null, script: false, ...over });
  const item = (over: Partial<AttentionItem>): AttentionItem =>
    ({ id: 'a1', appSessionId: 's', sessionId: null, kind: 'permission', request: { requestId: null, toolUseId: null, taskId: null, agentId: null }, summary: '', createdAt: t(-1), state: 'pending', stateChangedAt: t(-1), expiresAt: null, ...over }) as AttentionItem;
  const sources = (over: Partial<PlaceSources['record']> = {}, more: Partial<PlaceSources> = {}): PlaceSources => ({
    record: { archived: false, pinned: false, unread: false, lastSeen: { at: t(-10) }, person: person(), ...over }, items: [], running: false, activeAt: NOW - HOUR, triage: null, ...more,
  });
  const listed = (from: PlaceSources) => placeOf(placeInputOf(from), NOW);

  it('counts the items that ask for an answer, and a failure as a failure', () => {
    expect(waitsOf([item({}), item({ id: 'a2' as never, state: 'delivered' }), item({ id: 'a3' as never, kind: 'held_peer_message' }), item({ id: 'a4' as never, kind: 'error' })], undefined)).toEqual([{ id: 'a1', at: t(-1) }]);
    expect(listed(sources({}, { items: [item({ kind: 'error', state: 'retired' })] }))).toMatchObject({ place: 'attention', why: 'error' }); // seen, and never answered
    expect(listed(sources({ person: person({ promptAt: t(-0.5) }) }, { items: [item({ kind: 'error', state: 'retired' })] })).place).toBe('working');
  });

  it('tells a deferred task that came back from the one that was put away, whichever process names it', () => {
    const board = item({ id: 'board:t7' as never, kind: 'async_input', createdAt: t(-90), stateChangedAt: t(-3) });
    const [away] = waitsOf([board], undefined);
    expect(away!.at).toBe(t(-3));
    expect(waitsOf([{ ...board, id: `${'m'.repeat(20)}/board:t7` as never }], undefined)).toEqual([away]);
    expect(waitsOf([{ ...board, stateChangedAt: t(0) }], undefined)[0]!.id).not.toBe(away!.id);
  });

  it('keeps the holder’s own wait alongside unrelated tasks and requests', () => {
    const held: HeldState = { state: 'waiting', since: t(-1), what: 'input needed' };
    expect(waitsOf([], held)).toEqual([{ id: `held:${t(-1)}`, at: t(-1) }]);
    const task = item({ id: 'board:t1' as never, kind: 'async_input' });
    const before = placeInputOf(sources({}, { items: [task] }));
    expect(listed(sources({ held }, { items: [task], triage: triage('snoozed', { covers: coversOf(before) }) })).place).toBe('attention');
    expect(waitsOf([item({})], held)).toHaveLength(2);
    expect(waitsOf([], { ...held, state: 'busy' })).toEqual([]);
    expect(waitsOf([], { ...held, state: 'blocked', since: null })).toEqual([{ id: 'held:input needed', at: '' }]);
  });

  it('keeps the same dialog covered with or without its bridge, but not the next one', () => {
    const held: HeldState = { state: 'waiting', since: t(-2), what: 'input needed' };
    const dialog = item({ id: 'lane-a:s:q1' as never, kind: 'question', createdAt: t(-2) });
    const both = placeInputOf(sources({ held }, { items: [dialog] }));
    const terminal = placeInputOf(sources({ held }));
    const bridge = placeInputOf(sources({}, { items: [dialog] }));
    const after = (before: PlaceInput, current: PlaceInput) => place({ ...current, triage: triage('snoozed', { covers: coversOf(before) }) });
    expect(both.waits).toHaveLength(1);
    expect(after(both, terminal)).toBe('snoozed');
    expect(after(terminal, both)).toBe('snoozed');
    expect(after(bridge, terminal)).toBe('snoozed');
    expect(after(terminal, bridge)).toBe('snoozed');
    const asyncQuestion = item({ id: 'lane-a:s:async' as never, kind: 'async_input' });
    const beside = (items: AttentionItem[]) => placeInputOf(sources({ held }, { items: [asyncQuestion, ...items] }));
    expect(after(beside([]), beside([dialog]))).toBe('snoozed');
    expect(after(terminal, { ...both, waits: waitsOf([dialog, { ...dialog, id: 'lane-a:s:q2' as never }], held) })).toBe('attention');
    expect(after(both, { ...both, waits: waitsOf([{ ...dialog, createdAt: t(0) }], held) })).toBe('snoozed');
    expect(after(both, { ...both, waits: waitsOf([{ ...dialog, id: 'lane-a:s:q2' as never }], held) })).toBe('attention');
    expect(after(both, { ...both, waits: waitsOf([dialog], { ...held, since: t(0) }) })).toBe('attention');
  });

  // The terminal's status and its bridge's request are stamped by two clocks, some way apart
  it('keeps a dialog put away under the one name that was known, told later under the other', () => {
    const held: HeldState = { state: 'waiting', since: t(-2), what: 'input needed' };
    const request = (id: string, hours: number) => item({ id: `lane-a:s:${id}` as never, createdAt: t(hours) });
    const waitsNow = (from: PlaceSources) => placeInputOf(from).waits;
    const after = (before: PlaceSources, waits: PlaceInput['waits']) => place({ waits, triage: triage('snoozed', { covers: coversOf(placeInputOf(before)) }) });
    const terminal = sources({ held });
    const q1 = request('q1', -1.999);
    const both = sources({ held }, { items: [q1] });
    // the terminal's word first, then its bridge comes back
    expect(after(terminal, waitsNow(both))).toBe('snoozed');
    expect(after(terminal, waitsNow(sources({}, { items: [q1] })))).toBe('snoozed');
    // the bridge's request first, then the terminal's word alone
    expect(after(sources({}, { items: [q1] }), waitsNow(terminal))).toBe('snoozed');
    expect(after(both, waitsNow(terminal))).toBe('snoozed');
    // what opened after the act, a second one beside it, and one that took the place of a request they saw are news
    expect(after(terminal, waitsNow(sources({ held }, { items: [request('q2', -0.5)] })))).toBe('attention');
    expect(after(terminal, waitsNow(sources({ held }, { items: [q1, request('q2', -1.5)] })))).toBe('attention');
    expect(after(both, waitsNow(sources({ held }, { items: [request('q2', -1.5)] })))).toBe('attention');
    expect(after(sources({}, { items: [q1] }), waitsNow(sources({ held: { ...held, since: t(-0.5) } })))).toBe('attention');
    expect(after(sources({}, { items: [q1] }), waitsNow(sources({ held: { ...held, since: null } })))).toBe('attention');
  });

  it('counts an answer its turn may go on from once the turn is over', () => {
    const answered = person({ answer: { uuid: 'u' as never, at: new Date(NOW - 1000).toISOString() } });
    const at = (more: Partial<PlaceSources>, over: Partial<PlaceSources['record']> = {}, now = NOW) => placeOf(placeInputOf(sources({ person: answered, ...over }, more)), now);
    expect(at({ running: false })).toMatchObject({ place: 'attention', why: 'addressed' });
    expect(at({ running: null }).place).toBe('attention'); // nothing says that it runs
    // running: its hooks may, or a command it left in the background, which must not keep the answer from them
    const due = NOW - 1000 + ANSWER_MS;
    expect(at({ running: true })).toMatchObject({ place: 'working', changesAt: due });
    expect(at({ running: true }, {}, due).place).toBe('attention');
    // a terminal's own status tells the two apart
    const held = (state: HeldState['state']) => ({ held: { state, since: null, what: null } });
    expect(at({ running: true }, held('busy'), due).place).toBe('working');
    expect(at({ running: true }, held('shell')).place).toBe('attention');
    // a message sent before it stands
    expect(at({ running: true }, { person: { ...answered, addressed: { uuid: 'm' as never, at: t(-1) } } })).toMatchObject({ place: 'attention', since: NOW - HOUR });
    // completed on that answer, it stays so when the turn ends there
    const input = placeInputOf(sources({ person: answered }, { running: true }));
    const completed = triage('completed', { at: t(0), covers: coversOf(input) });
    expect(placeOf(placeInputOf(sources({ person: person({ addressed: answered.answer! }) }, { triage: completed })), NOW).place).toBe('completed');
  });

  // docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "One rule still decides the place"
  it('raises a member of a team for what waits and for an answer to the person, and for no other word of its own', () => {
    const answered = { uuid: 'a' as never, at: t(-2) };
    const at = (over: Partial<PersonFacts>, more: Partial<PlaceSources> = {}, record: Partial<PlaceSources['record']> = {}) =>
      placeOf({ ...placeInputOf(sources({ person: person({ promptAt: t(-4), answered: null, ...over }), lastSeen: { at: t(-4) }, ...record }, more)), member: true }, NOW).place;
    const message = { uuid: 'm' as never, at: t(-1) };
    expect(at({ addressed: message })).toBe('working');
    expect(at({ addressed: message }, { triage: triage('completed', { at: t(-1.5) }) })).toBe('working'); // reopened, and counted with its team
    expect(at({ addressed: message }, { items: [item({ id: 'q' as never })] })).toBe('attention');
    // its answer brings it up, with a message of its own after it too, until that answer is read
    expect(at({ addressed: message, answered })).toBe('attention');
    expect(at({ addressed: message, answered }, {}, { lastSeen: { at: t(-1.5) } })).toBe('working');
    expect(at({ addressed: message, answered, words: [{ id: 'a', at: t(-2) }, { id: 'm', at: t(-1) }] }, {}, { readAhead: ['a'] })).toBe('working');
    // one its turn may go on from is said once the turn is over
    const going = { answer: { uuid: 'b' as never, at: new Date(NOW - 1000).toISOString() } };
    expect(at(going, { running: true })).toBe('working');
    expect(at(going, { running: false })).toBe('attention');
    // facts that do not say it, an older machine's, raise it as they did
    expect(at({ addressed: message, answered: undefined })).toBe('attention');
  });

  it('reads what it does not know as something to look at', () => {
    expect(listed(sources({ person: undefined, unread: true })).place).toBe('attention');
    expect(listed(sources({ person: undefined })).place).toBe('working');
    expect(listed(sources({ person: person({ promptAt: null, unsure: t(-2) }) })).place).toBe('attention');
    expect(listed(sources({ person: person({ promptAt: null, unsure: t(-2) }), lastSeen: { at: t(-1) } })).place).toBe('working');
  });

  it('raises no session that other sessions drive for being longer than the reader looks, nor one that works on after an error', () => {
    const long = person({ promptAt: null, unsure: t(-40), cut: true });
    expect(listed(sources({ person: long, lastSeen: { at: null } }, { running: true })).place).toBe('working');
    expect(listed(sources({ person: long, lastSeen: { at: null } }, { running: false })).place).toBe('working');
    const failed = person({ error: { uuid: 'e' as never, at: t(-2) } });
    expect(listed(sources({ person: failed }, { running: true })).place).toBe('working');
    expect(listed(sources({ person: failed }, { running: false }))).toMatchObject({ place: 'attention', why: 'error' });
  });

  it('takes a command typed at the terminal for a look', () => {
    expect(listed(sources({ person: person({ addressed: { uuid: 'u' as never, at: t(-2) }, presentAt: t(-1) }) })).place).toBe('working');
    expect(listed(sources({ person: person({ presentAt: t(-0.5) }) }, { triage: triage('snoozed') })).place).toBe('snoozed'); // `/snooze` itself
  });
});
