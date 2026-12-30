// The copy this Mac kept of a conversation on another machine, in this window (./saved-copy.ts): what is handed to main and
// when, and what is shown until the session's own transcript is there.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { SAVED_BYTES, savedOf } from '@shared/sessions/saved';
import type { RemoteView } from '@shared/ipc/schema/remote';
import { addressOf } from '@shared/machine/address';
import { record } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { loadSyntheticJournal } from '../../../../test/support/fixtures';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { journalToEvents } from '../transcript/dev/journal';
import { asHead } from '../transcript/model/cut';
import { historyGapEvent } from '../transcript/model/gap';
import { savedKeyOf } from '../transcript/model/keys';
import { restingRows, rowsOf, withAllExpanded } from '../transcript/model/derive';
import { applyEvents, createState } from '../transcript/model/reduce';
import type { Cell } from '../transcript/model/rows';
import { builder } from '../transcript/model/test-events';
import { factsOf, textOf, wordsOfCall } from '../transcript/model/told';
import type { TranscriptSource } from '../transcript/source/types';
import { forgetTranscriptScroll, listMounted, recordTranscriptScroll, transcriptScrollOf } from '../transcript/view/scroll-carry';
import { applyRemoteView, resetRemoteLaneBStore } from './remote-session';
import { forgetSavedCopies, resetSavedCopies, savedClassOf, savedSource, savedText, startSavedCopies, terminalOlder, useSavedCopy } from './saved-copy';

const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
const HERE = addressOf(TEST_MACHINE, 'app-l' as AppSessionId);
const stateOf = (events: readonly SessionEvent[]) => applyEvents(createState(null, null), [...events]);
const talk = (...texts: string[]) => {
  const b = builder();
  texts.forEach((text, i) => {
    b.turn(`u${i}`, text);
    b.text(`m${i}`, 0, `answer to ${text}`);
    b.end([`u${i}`]);
  });
  return b.events;
};
const view = (state: RemoteView['state'], over: Partial<RemoteView> = {}): void =>
  applyRemoteView({ appSessionId: REMOTE, view: { state, reason: null, missing: [], verifies: true, ...over } });

/** A source a test feeds. */
function feed(key: string, events: SessionEvent[]) {
  let tell: (events: SessionEvent[]) => void = () => {};
  const source: TranscriptSource = { key, subscribe: (listener) => ((tell = listener), () => {}), snapshot: async () => events };
  return { source, more: (next: SessionEvent[]) => tell(next) };
}

let fake: FakeClient;
beforeEach(() => {
  fake = fakeClient({ 'remote.save': undefined, 'remote.keeps': { under: 'w1' } });
  resetRemoteLaneBStore();
  resetSavedCopies();
  useSessions.setState({ records: new Map([[REMOTE, record(REMOTE)]]) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  forgetTranscriptScroll(REMOTE);
});

describe('what a copy holds of a transcript', () => {
  const rowsIn = async (events: readonly SessionEvent[]) => {
    const state = withAllExpanded(stateOf(await savedSource(REMOTE, events).snapshot()));
    return restingRows(state, rowsOf(state), true);
  };

  it.each(['agents-and-messages', 'boundaries', 'denials', 'edit-and-receipt', 'exploration-and-web', 'hooks-after-answer', 'plan-outcomes'])('%s: draws as its events do, reduced', async (name) => {
    const events = journalToEvents(loadSyntheticJournal(name));
    const copy = JSON.parse(savedText(stateOf(events))) as SessionEvent[];
    expect(await rowsIn(copy)).toEqual(await rowsIn(events.flatMap((event) => savedOf(event) ?? [])));
    expect(copy.length).toBeGreaterThan(2);
    // each row of the copy is one the session's own transcript has: a reader's place in the one is a place in the other
    expect(rowsOf(stateOf(events)).map((row) => row.id)).toEqual(expect.arrayContaining(restingRows(stateOf(copy), rowsOf(stateOf(copy)), true).map((row) => row.id)));
  });

  it('its calls keep their words and claim nothing they did', async () => {
    const copy = JSON.parse(savedText(stateOf(journalToEvents(loadSyntheticJournal('exploration-and-web'))))) as SessionEvent[];
    const cells = (await rowsIn(copy)).flatMap((row): Cell[] => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []));
    expect(cells.map((cell) => [textOf(wordsOfCall(cell)), factsOf(cell).length])).toEqual([
      ['Searched the files in src', 0], ['Looked for files', 0], ['Read derive.ts', 0], ['Read reduce.ts', 0], ['Read rows.ts', 0], ['Read keys.ts', 0], ['Read copy.ts', 0], ['Read time.ts', 0],
      ['Searched the web', 0], ['Read a page', 0], ['Read the skill test-driven-development', 0], ['Used a tool', 0], ['Used a tool', 0],
    ]);
    expect(cells.every((cell) => cell.large?.leftOut === true && cell.outcome === undefined && cell.error === undefined)).toBe(true);
  });

  it('a call that ran then says so, with no end of its turn; a message to the person is drawn as one', async () => {
    const b = builder();
    b.turn('u1', 'Test it');
    b.toolUse('t1', 'Bash', { command: 'pnpm test', description: 'Run the tests' });
    b.toolUse('t2', 'mcp__to-human__message', { text: 'Nearly there.' });
    const rows = await rowsIn(JSON.parse(savedText(stateOf(b.events))) as SessionEvent[]);
    const cells = rows.flatMap((row): Cell[] => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []));
    expect(cells.map((cell) => [textOf(wordsOfCall(cell)), factsOf(cell).map(({ text }) => text)])).toEqual([['Run the tests', ['was running then']]]);
    expect(JSON.stringify(rows)).toContain('Nearly there.');
    expect(rows.map((row) => row.kind)).not.toContain('divider');
    expect(JSON.stringify(rows)).not.toMatch(/Stopped|"stopped"|"running"/);
  });

  it('a message to the person held cut ends the copy like any other words', () => {
    const b = builder();
    b.turn('u1', 'one');
    b.toolUse('t1', 'mcp__to-human__message', { text: 'The beginning of a report' });
    b.text('m1', 0, 'after it');
    const cut = b.events.map((event) => (event.kind === 'tool.use' ? { ...event, light: [['input.text', 9_000]] } : event)) as SessionEvent[];
    const copy = savedText(stateOf(cut));
    expect(copy).toContain('after it');
    expect(copy).not.toContain('The beginning');
  });

  it('a call its turn ended without is stopped, as it was', async () => {
    const b = builder();
    b.turn('u1', 'Test it');
    b.toolUse('t1', 'Bash', { command: 'pnpm test', description: 'Run the tests' });
    b.end(['u1']);
    const rows = await rowsIn(JSON.parse(savedText(stateOf(b.events))) as SessionEvent[]);
    expect(JSON.stringify(rows)).not.toContain('was running then');
    const live = withAllExpanded(stateOf(b.events));
    const outcomes = (of: typeof rows) => of.flatMap((row): Cell[] => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : [])).map((cell) => [cell.status, cell.outcome]);
    expect(outcomes(rows)).toEqual(outcomes(rowsOf(live)));
  });

  it.each(['Agent', 'Task'])('%s: one that worked then is not said to have finished, one that ended is', async (tool) => {
    const b = builder();
    b.turn('u1', 'Look into it');
    b.toolUse('t1', tool, { description: 'Check the login', prompt: 'x', subagent_type: 'Explore' });
    b.toolUse('t2', tool, { description: 'Check the logout', prompt: 'x', subagent_type: 'Explore' });
    b.result('t2', 'Async agent launched successfully. SECRET', { structured: { isAsync: true, status: 'async_launched', agentId: 'a2', prompt: 'SECRET' } });
    b.toolUse('t3', tool, { description: 'Check the tests', prompt: 'x', subagent_type: 'Explore' });
    b.result('t3', 'All good');
    const copy = savedText(stateOf(b.events));
    expect(copy).not.toMatch(/SECRET|All good/);
    const rows = (await rowsIn(JSON.parse(copy) as SessionEvent[])).filter((row) => row.kind === 'subagent');
    expect(Object.fromEntries(rows.flatMap((row) => row.agents.map((ref) => [ref.name, [row.statuses[ref.taskId], row.told?.[ref.taskId]?.said]])))).toEqual({
      'Check the login': ['unknown', 'was running then'],
      'Check the logout': ['unknown', 'was running then'],
      'Check the tests': ['finished', null],
    });
  });

  it('with no words of the conversation it is nothing', () => {
    const b = builder();
    b.turn('u1', 'one');
    b.text('m1', 0, 'the answer');
    b.end(['u1']);
    const cut = b.events.map((event) => (event.kind === 'assistant.block.complete' ? { ...event, light: [['block.text', 9_000]] } : event)) as SessionEvent[];
    expect(savedText(stateOf(cut))).toBe('[]');
  });

  it('begins after the newest words this window holds cut', () => {
    const events = talk('one', 'two', 'three');
    const cut = events.map((event, i) => (i === 5 ? asHead({ ...event, light: [['content', 900]] } as never) : event));
    expect(cut[5]!.kind).toBe('user.message');
    const copy = savedText(stateOf(cut));
    expect(copy).not.toContain('answer to one');
    expect(copy).not.toMatch(/"text":"two"/);
    expect(copy).toContain('answer to two');
    expect(copy).toContain('three');
  });

  it('holds the newest that fit', () => {
    const copy = savedText(stateOf(talk(...Array.from({ length: 12 }, (_, i) => `${i}:${'é'.repeat(30_000)}`))));
    expect(new TextEncoder().encode(copy).length).toBeLessThanOrEqual(SAVED_BYTES);
    expect(copy).toContain('answer to 11:');
    expect(copy).not.toContain('answer to 1:');
  });
});

describe('handed to main', () => {
  const texts = () => (fake.invoked('remote.save') as { of: string; text: string; asOf: string }[]).map(({ text }) => text);
  async function open(key: AppSessionId, events = talk('one')) {
    vi.useFakeTimers({ now: new Date('2026-12-29T10:00:00.000Z') });
    const stop = startSavedCopies(fake.client);
    const fed = feed(key, events);
    void useTranscriptStore.getState().attach(key, fed.source);
    await vi.advanceTimersByTimeAsync(0);
    return { ...fed, stop };
  }

  it('gathers what comes together, and goes again no sooner than every 10 s', async () => {
    view('current');
    const { more, stop } = await open(REMOTE);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(texts()).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(texts()).toHaveLength(1);
    expect(fake.invoked('remote.save')[0]).toMatchObject({ of: REMOTE, under: 'w1', place: null, asOf: '2026-12-29T10:00:05.000Z' });
    const b = builder('2026-12-29T10:01:00.000Z');
    b.turn('u9', 'more');
    more(b.events.map((event, i) => ({ ...event, id: `x${i}` }) as SessionEvent));
    await vi.advanceTimersByTimeAsync(9_900);
    expect(texts()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(texts()).toHaveLength(2);
    expect(texts()[1]).toContain('more');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(texts()).toHaveLength(2); // nothing changed
    stop();
  });

  it.each(['unknown', 'last-known', 'catching-up', 'unverified'] as const)('nothing of a view that is %s, or was kept', async (state) => {
    view(state);
    const { stop } = await open(REMOTE);
    await vi.advanceTimersByTimeAsync(30_000);
    view('current', { kept: true });
    await vi.advanceTimersByTimeAsync(30_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(texts()).toEqual([]);
    stop();
  });

  it('at once as its machine stops vouching for it, as of then, and not after', async () => {
    view('current');
    const { stop } = await open(REMOTE);
    await vi.advanceTimersByTimeAsync(1_000);
    view('last-known', { reason: 'route' });
    expect(fake.invoked('remote.save')).toMatchObject([{ asOf: '2026-12-29T10:00:01.000Z' }]);
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(texts()).toHaveLength(1);
    stop();
  });

  it('under what main said as it was read: not before it said so, not after it says otherwise until it is read anew', async () => {
    let under: string | null = null;
    fake = fakeClient({ 'remote.save': undefined, 'remote.keeps': () => ({ under }) });
    view('current');
    const { stop, source } = await open(REMOTE);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fake.invoked('remote.keeps')).toEqual([{ of: REMOTE, lane: 'B' }]);
    expect(texts()).toEqual([]);
    fake.event('remote.kept', { of: REMOTE, under: 'w1' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(texts()).toHaveLength(1);
    fake.event('remote.kept', { of: REMOTE, under: 'w2' });
    const b = builder('2026-12-29T10:01:00.000Z');
    b.turn('u9', 'more');
    recordTranscriptScroll(REMOTE, { following: false, anchor: 'r1', within: 1 });
    await vi.advanceTimersByTimeAsync(30_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(texts()).toHaveLength(1);
    under = 'w2';
    useTranscriptStore.getState().detach(REMOTE);
    void useTranscriptStore.getState().attach(REMOTE, source);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.invoked('remote.save')).toMatchObject([{ under: 'w1' }, { under: 'w2' }]);
    stop();
  });

  it('with where the reader is, also when that alone changed, and what is left as its last view goes', async () => {
    view('current');
    const { stop } = await open(REMOTE);
    await vi.advanceTimersByTimeAsync(5_000);
    recordTranscriptScroll(REMOTE, { following: false, anchor: 'r1', within: 12.5 });
    await vi.advanceTimersByTimeAsync(10_000);
    recordTranscriptScroll(REMOTE, { following: true, anchor: 'r9', within: 0 });
    useTranscriptStore.getState().detach(REMOTE);
    expect((fake.invoked('remote.save') as { place: unknown }[]).map(({ place }) => place)).toEqual([null, { anchor: 'r1', within: 12.5 }, null]);
    stop();
  });

  it('as the window goes', async () => {
    view('current');
    const { stop } = await open(REMOTE);
    window.dispatchEvent(new Event('pagehide'));
    expect(texts()).toHaveLength(1);
    stop();
  });

  it('nothing where there are no words, but where its machine says that there are none: that takes the copy away', async () => {
    view('current');
    terminalOlder.set(REMOTE, () => true);
    const { stop } = await open(REMOTE, []);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(texts()).toEqual([]);
    terminalOlder.set(REMOTE, () => false);
    window.dispatchEvent(new Event('pagehide'));
    expect(texts()).toEqual(['[]']);
    terminalOlder.clear();
    stop();
  });

  it('that there is nothing any more once all of it was rewound', async () => {
    view('current');
    const b = builder();
    b.turn('u1', 'Try it this way');
    b.text('m1', 0, 'Done');
    b.end(['u1']);
    b.emit('boundary.rewind', { targetMessageUuid: 'u1' as never, precedingAssistantUuid: null, prefillText: null });
    const { stop } = await open(REMOTE, b.events);
    expect(useTranscriptStore.getState().rows(REMOTE).map((row) => row.kind)).toEqual(['time', 'boundary']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(texts()).toEqual(['[]']);
    stop();
  });

  it('that too where its machine is lost before it was handed over', async () => {
    view('current');
    const b = builder();
    b.turn('u1', 'Try it this way');
    b.end(['u1']);
    b.emit('boundary.rewind', { targetMessageUuid: 'u1' as never, precedingAssistantUuid: null, prefillText: null });
    const { stop } = await open(REMOTE, b.events);
    view('last-known');
    expect(texts()).toEqual(['[]']);
    stop();
  });

  it('nothing where the newest has no words but the conversation has: what was saved stays', async () => {
    view('current');
    const b = builder();
    b.turn('u1', 'Read all of it');
    for (let i = 0; i < 700; i += 1) b.toolUse(`t${i}`, 'Bash', { description: `${i} ${'long '.repeat(45)}` });
    expect(savedText(stateOf(b.events))).toBe('[]');
    const { stop } = await open(REMOTE, b.events);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(texts()).toEqual([]);
    stop();
  });

  it('nothing of this Mac’s own sessions', async () => {
    applyRemoteView({ appSessionId: HERE, view: { state: 'current', reason: null, missing: [], verifies: true } });
    const { stop } = await open(HERE);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(texts()).toEqual([]);
    stop();
  });
});

describe('shown', () => {
  beforeAll(() => import('./SavedTranscript'), 60_000);
  const COPY = { asOf: '2026-12-29T08:00:00.000Z', place: { anchor: 'r3', within: 4 }, text: savedText(stateOf(talk('one'))) };
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  const shown = (id: AppSessionId | null = REMOTE) => renderHook(() => useSavedCopy(id, fake.client));

  it('until the session’s own transcript has rows, and then never again', async () => {
    const { result } = shown();
    expect(result.current).toBeNull();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    expect(result.current?.asOf).toBe(COPY.asOf);
    const { source } = feed(REMOTE, talk('one', 'two'));
    act(() => void useTranscriptStore.getState().attach(REMOTE, source));
    expect(result.current).not.toBeNull(); // on its way
    await settle();
    expect(result.current).toBeNull();
    expect(fake.invoked('remote.saved')).toHaveLength(1);
  });

  it('a transcript that came empty is its machine’s word only once the machine vouches for it', async () => {
    const { result } = shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    act(() => void useTranscriptStore.getState().attach(REMOTE, feed(REMOTE, []).source));
    await settle();
    act(() => view('unverified'));
    expect(result.current).not.toBeNull();
    act(() => view('current'));
    expect(result.current).toBeNull();
  });

  it('a read that failed, or brought only that history is missing, takes nothing away', async () => {
    const { result } = shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    act(() => view('current'));
    act(() => void useTranscriptStore.getState().attach(REMOTE, { key: REMOTE, subscribe: () => () => {}, snapshot: () => Promise.reject(new Error('no')) }).catch(() => {}));
    await settle();
    expect(useTranscriptStore.getState().entries[REMOTE]?.phase).toBe('failed');
    expect(result.current).not.toBeNull();
    act(() => void useTranscriptStore.getState().attach(REMOTE, feed(REMOTE, [historyGapEvent('app-r', 'gap', '2026-12-29T09:00:00.000Z', 's' as never)]).source));
    await settle();
    expect(useTranscriptStore.getState().rows(REMOTE).map((row) => row.kind)).toContain('gap');
    expect(result.current).not.toBeNull();
  });

  it('brings back where the reader was, but not over a place of this run', async () => {
    shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    expect(transcriptScrollOf(REMOTE)).toEqual({ following: false, anchor: 'r3', within: 4 });
    act(() => forgetSavedCopies(() => true));
    expect(transcriptScrollOf(REMOTE)).toBeNull();
    recordTranscriptScroll(REMOTE, { following: true, anchor: null, within: 0 });
    shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    expect(transcriptScrollOf(REMOTE)?.following).toBe(true);
  });

  it('stays while the reader has words of it selected, ten seconds at most', async () => {
    const words = document.body.appendChild(Object.assign(document.createElement('p'), { className: savedClassOf(REMOTE), textContent: 'The login works again.' }));
    const select = (on: boolean) => {
      if (on) document.getSelection()!.selectAllChildren(words);
      else document.getSelection()!.removeAllRanges();
      document.dispatchEvent(new Event('selectionchange'));
    };
    for (const end of ['they let go', 'the time is over'] as const) {
      const { result, unmount } = shown();
      await act(() => fake.reply('remote.saved', { copy: COPY }));
      select(true);
      vi.useFakeTimers();
      act(() => void useTranscriptStore.getState().attach(REMOTE, feed(REMOTE, talk('two')).source));
      await act(() => vi.advanceTimersByTimeAsync(9_000));
      expect(result.current).not.toBeNull();
      await act(async () => (end === 'they let go' ? select(false) : void (await vi.advanceTimersByTimeAsync(1_000))));
      expect(result.current).toBeNull();
      vi.useRealTimers();
      unmount();
      useTranscriptStore.getState().drop(REMOTE);
    }
    words.remove();
  });

  it('a selection in another session’s copy keeps nothing, and one let go after the session began anew takes nothing away', async () => {
    const words = document.body.appendChild(Object.assign(document.createElement('p'), { className: savedClassOf(addressOf(OTHER_MACHINE, 'app-o' as AppSessionId)), textContent: 'Other words.' }));
    document.getSelection()!.selectAllChildren(words);
    const first = shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    act(() => void useTranscriptStore.getState().attach(REMOTE, feed(REMOTE, talk('two')).source));
    await settle();
    expect(first.result.current).toBeNull();
    first.unmount();
    useTranscriptStore.getState().drop(REMOTE);

    words.className = savedClassOf(REMOTE);
    const { result } = shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    let reset = () => {};
    const { source } = feed(REMOTE, talk('two'));
    const events = [talk('two')];
    act(() => void useTranscriptStore.getState().attach(REMOTE, { ...source, snapshot: () => (events.length > 0 ? Promise.resolve(events.pop()!) : new Promise(() => {})), onReset: (listener) => ((reset = listener), () => {}) }));
    await settle();
    expect(result.current).not.toBeNull();
    act(() => reset());
    act(() => {
      document.getSelection()!.removeAllRanges();
      document.dispatchEvent(new Event('selectionchange'));
    });
    expect(result.current).not.toBeNull();
    words.remove();
  });

  it('its rows go from the window once it has', async () => {
    const { result } = shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    act(() => void useTranscriptStore.getState().attach(savedKeyOf(REMOTE), result.current!.source));
    await settle();
    act(() => void useTranscriptStore.getState().attach(REMOTE, feed(REMOTE, talk('two')).source));
    await settle();
    await settle();
    expect(result.current).toBeNull();
    expect(useTranscriptStore.getState().entries[savedKeyOf(REMOTE)]).toBeUndefined();
  });

  it('gives the place also to a session’s own transcript that was there first, while its reader has not moved', async () => {
    let still = true;
    const bring = vi.fn();
    const off = listMounted(REMOTE, { now: () => null, opened: () => still, bring, stand: () => null, settle: () => {}, element: null });
    recordTranscriptScroll(REMOTE, { following: true, anchor: 'r9', within: 0 }); // it came to rest at its end
    for (const moved of [false, true]) {
      still = !moved;
      const { unmount } = shown();
      act(() => void useTranscriptStore.getState().attach(REMOTE, feed(REMOTE, talk('two')).source));
      await settle();
      await act(() => fake.reply('remote.saved', { copy: COPY }));
      unmount();
      useTranscriptStore.getState().drop(REMOTE);
    }
    expect(bring.mock.calls).toEqual([[{ following: false, anchor: 'r3', within: 4 }]]);
    off();
  });

  it('not one that comes after its machine’s word', async () => {
    const { result } = shown();
    act(() => void useTranscriptStore.getState().attach(REMOTE, feed(REMOTE, talk('two')).source));
    await settle();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    expect(result.current).toBeNull();
  });

  it('is gone with its rows in the step main says so, also on its way', async () => {
    const stop = startSavedCopies(fake.client);
    const { result } = shown();
    act(() => fake.event('remote.unsaved', { of: REMOTE }));
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    expect(result.current).toBeNull();
    const again = shown();
    await act(() => fake.reply('remote.saved', { copy: COPY }));
    act(() => void useTranscriptStore.getState().attach(savedKeyOf(REMOTE), again.result.current!.source));
    await settle();
    expect(useTranscriptStore.getState().rows(savedKeyOf(REMOTE)).length).toBeGreaterThan(0);
    act(() => fake.event('remote.unsaved', { of: null }));
    expect(again.result.current).toBeNull();
    expect(useTranscriptStore.getState().entries[savedKeyOf(REMOTE)]).toBeUndefined();
    act(() => forgetSavedCopies(() => true)); // twice is once
    stop();
  });

  it('is asked for no session of this Mac, and no copy is no words', async () => {
    shown(HERE);
    shown(null);
    expect(fake.invoked('remote.saved')).toEqual([]);
    const { result } = shown();
    await act(() => fake.reply('remote.saved', { copy: null }));
    expect(result.current).toBeNull();
  });
});
