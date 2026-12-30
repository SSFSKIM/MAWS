// RW10 P1, P2 and P9: the one way to a place. What each answer comes to, for the person and for the caller; when nothing
// is asked; and what is done where the machine doesn't serve the ask.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useLayout } from '../../stores/layout';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../../test-support/shell-stores';
import { builder } from '../model/test-events';
import type { SeekResult, TranscriptSource } from '../source/types';
import { setHistoryHost } from './ask';
import { noPlaceWords } from './copy';
import { endFarOf, goToPlace, stopGoing } from './go';
import { farOf, leaveFar, NO_FAR } from './store';
import { TestHost } from './test-host';

const file = scenarioFile('nine-sessions');
const APP = pageScenario(file).sessions[0]!.appId as AppSessionId;
const NOW = 'now' as SessionId;
const BEFORE = 'before' as SessionId;
const id = (s: string) => s as MessageUuid;
const talk = (from: number, to: number, name = '') => {
  const b = builder();
  for (let n = 1; n <= to; n++) {
    b.turn(`${name}u${n}`);
    b.text(`${name}m${n}`, 0, `answer ${n}`);
    b.end([`${name}u${n}`]);
  }
  return b.events.slice((from - 1) * 4);
};
let host: TestHost;
let off: () => void;
const inConversation = (conversation: string | null, app = APP) => {
  const record = { ...useSessions.getState().records.get(APP)!, appId: app, engineSessionId: conversation as SessionId | null };
  useSessions.setState({ records: new Map([...useSessions.getState().records, [app, record]]), engine: new Map() });
};
/** The present: the conversation's last turns, attached. */
async function present(more: Partial<TranscriptSource> = {}, from = 8) {
  const events = talk(from, 9).map((event) => ({ ...event, sessionId: NOW }));
  await useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events), ...more });
}
const go = (message: string, more: object = {}, machine: string = TEST_MACHINE) => goToPlace({ tab: APP, machine, place: { conversation: NOW, message: id(message), ...more } });
const drawn = () => farOf(APP).open?.window.held.events.flatMap((event) => (event.kind === 'user.message' ? [event.messageUuid] : [])) ?? null;
const jumped = () => useTranscriptStore.getState().entries[APP]!.jump?.focus;
const said = () => { const { said: s } = farOf(APP); return s && noPlaceWords(s.why, 'that Mac'); };

beforeEach(async () => {
  resetShellStores();
  fillStores(file);
  useLayout.getState().openSession(APP);
  host = new TestHost();
  off = setHistoryHost(host);
  host.keep(NOW, talk(1, 9), APP);
  inConversation(NOW);
  await present();
});
afterEach(() => {
  leaveFar(APP);
  stopGoing(APP);
  off();
  useTranscriptStore.getState().drop(APP);
  vi.useRealTimers();
});

describe('a place the present draws', () => {
  it('is gone to there, and nothing is asked', async () => {
    expect(await go('m9-u0')).toBe('present');
    expect(jumped()).toBe('text:m9:0');
    expect(host.asked).toEqual([]);
    expect(farOf(APP).open).toBeNull();
  });
  it('brings the present back over a far window', async () => {
    await go('m2-u0');
    expect(farOf(APP).open).not.toBeNull();
    expect(await go('m9-u0')).toBe('present');
    expect(farOf(APP).open).toBeNull();
  });
  it('is asked for where the present is of another conversation, though it draws a message of that id', async () => {
    host.keep(BEFORE, talk(1, 9));
    inConversation(NOW);
    await go('m9-u0', { conversation: BEFORE });
    expect(host.asked[0]!.ask.of).toEqual({ conversation: BEFORE });
    expect(jumped()).toBeUndefined();
  });
});

describe('a place the present holds part of', () => {
  const shown = async (events: SessionEvent[], from = 0) => {
    useTranscriptStore.getState().drop(APP);
    host.keep(NOW, events, APP);
    await useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: () => Promise.resolve(host.conversations.get(NOW)!.events.slice(from)) });
  };
  it('is asked for where its block is none of those that are loaded', async () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'first', { messageUuid: id('m1') });
    b.text('m1', 1, 'second', { messageUuid: id('m1') });
    b.end(['u1']);
    await shown(b.events, 3);
    expect(await go('m1', { block: 1 })).toBe('present');
    expect(await go('m1', { block: 0 })).toBe('window');
  });
  it('is the row that draws it, of what came between two turns too', async () => {
    const b = builder();
    b.turn('u1');
    b.end(['u1']);
    b.emit('user.message', { messageUuid: id('n1'), content: 'Done', isReplay: false, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [{ class: 'task', taskId: 't', toolUseId: null, runId: 'run-1', outcome: 'completed', summary: 'The build is done', durationMs: null, outputFile: null, detail: null }] });
    await shown(b.events);
    expect(await go('n1', { words: 'build' })).toBe('present');
    expect(jumped()).toBe('notice:run-1');
    expect(useTranscriptStore.getState().entries[APP]!.jump?.place).toEqual({ words: 'build' });
  });
});

describe('a place that is not loaded', () => {
  it('opens as a far window around it, and another place replaces it', async () => {
    expect(await go('m2-u0', { block: 0, words: 'answer' })).toBe('window');
    expect(drawn()).toEqual(['u1', 'u2']);
    expect(farOf(APP).open!.landing).toEqual({ message: 'm2-u0', block: 0, words: 'answer' });
    expect(host.asked).toEqual([{ machine: TEST_MACHINE, ask: { of: { conversation: NOW }, from: { around: { message: 'm2-u0', block: 0, words: 'answer' } } } }]);
    const first = farOf(APP).open!.window;
    await go('m5-u0');
    expect(farOf(APP).open!.window).not.toBe(first);
    expect(drawn()).toEqual(['u4', 'u5']);
  });
  it('opens there too where the present holds the message only for what it says of what is drawn (RW10 G13)', async () => {
    useTranscriptStore.getState().drop(APP);
    const at = talk(1, 9).find((event) => event.kind === 'user.message' && event.messageUuid === 'u8')!.seq!;
    await present({ from: () => ({ seq: at - 1, idx: 0 }) }, 2);
    expect(await go('m2-u0')).toBe('window');
    expect(await go('m9-u0')).toBe('present');
  });
  it('lands in the present once that has it, which was still being read', async () => {
    useTranscriptStore.getState().drop(APP);
    let release!: () => void;
    const events = talk(1, 9).map((event) => ({ ...event, sessionId: NOW }));
    void useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: () => new Promise((resolve) => (release = () => resolve(events))) });
    const going = go('m2-u0');
    await Promise.resolve();
    setTimeout(() => release(), 20);
    expect(await going).toBe('present');
    expect(jumped()).toBe('text:m2:0');
  });
  it('shows how far the machine has read, and can be called off', async () => {
    vi.useFakeTimers();
    host.first.push({ is: 'reading', share: 0.4 }, { is: 'reading', share: 0.8 });
    const going = go('m2-u0');
    await vi.advanceTimersByTimeAsync(10);
    expect(farOf(APP).going).toEqual({ is: 'finding', share: 0.4 });
    stopGoing(APP);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await going).toBe('stopped');
    expect(farOf(APP)).toMatchObject({ going: null, open: null });
  });
  it('waits for a machine that doesn’t answer, and goes on once it does', async () => {
    host.cut();
    const going = go('m2-u0');
    await vi.waitFor(() => expect(farOf(APP).going).toEqual({ is: 'waiting', machine: TEST_MACHINE }));
    host.mend();
    expect(await going).toBe('window');
  });
  it('gives way to the next one', async () => {
    host.delayMs = 20;
    const first = go('m2-u0');
    const second = go('m5-u0');
    expect(await first).toBe('stopped');
    expect(await second).toBe('window');
    expect(drawn()).toEqual(['u4', 'u5']);
  });
});

describe('a place that comes to nothing', () => {
  it.each(['rewound', 'replaced', 'absent', 'cleaned'] as const)('says it was %s where the person is, and moves nothing', async (why) => {
    host.first.push({ is: 'gone', why });
    expect(await go('m2-u0')).toBe('said');
    expect(farOf(APP)).toMatchObject({ open: null, going: null, said: { why, open: null } });
    expect(jumped()).toBeUndefined();
  });
  it('says it can’t be opened, whatever the reason was', async () => {
    host.first.push({ is: 'unavailable' });
    expect(await go('m2-u0')).toBe('said');
    expect(said()).toBe('This conversation can’t be opened.');
  });
  it('is asked for with the app session alone by an old input, and says it isn’t in this conversation', async () => {
    expect(await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { message: id('other') } })).toBe('said');
    expect(host.asked[0]!.ask.of).toEqual({ appSessionId: APP });
    expect(said()).toBe('This message isn’t in this session’s present conversation.');
    expect(await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { message: id('m2-u0') } })).toBe('window');
  });
  it('says it as a notice where the tab isn’t in view', async () => {
    useLayout.getState().closeTab?.(`session:${APP}` as never, 0 as never);
    resetShellStores();
    fillStores(file);
    inConversation(NOW);
    host.first.push({ is: 'gone', why: 'rewound' });
    expect(await go('m2-u0')).toBe('said');
    expect(useNotices.getState().notices.at(-1)!.text).toBe('This message was taken back. It isn’t in this conversation any more.');
    expect(farOf(APP).said).toBeNull();
  });
});

describe('a tab with a far window', () => {
  const OTHER = pageScenario(file).sessions[1]!.appId as AppSessionId;
  const { openSession, closeTab, dropSession } = useLayout.getState();
  const kept = (key: string) => key in useTranscriptStore.getState().entries;
  it('keeps it while another is shown, and lets it go with everything read into it once its session is removed', async () => {
    await go('m2-u0');
    const { window } = farOf(APP).open!;
    await useTranscriptStore.getState().attach(window.key, window);
    openSession(OTHER);
    openSession(APP);
    expect(farOf(APP).open!.window).toBe(window);
    host.cut();
    window.loadNewer(); // which waits for the machine
    await vi.waitFor(() => expect(window.state.getState().away).toBe(true));
    dropSession(APP);
    expect(farOf(APP)).toEqual(NO_FAR);
    await vi.waitFor(() => expect(kept(window.key)).toBe(false));
    const asked = host.asked.length;
    host.mend();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(host.asked).toHaveLength(asked);
  });
  it('is not gone on looking for once the tab closes', async () => {
    openSession(OTHER, { here: true });
    host.cut();
    const going = goToPlace({ tab: OTHER, machine: TEST_MACHINE, place: { conversation: BEFORE, message: id('m2-u0') } });
    await vi.waitFor(() => expect(farOf(OTHER).going?.is).toBe('waiting'));
    closeTab(`session:${OTHER}`);
    expect(await going).toBe('stopped');
    expect(farOf(OTHER)).toEqual(NO_FAR);
    host.mend();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(host.asked).toHaveLength(1);
  });
  it('goes with the access to the machine it was read from, whichever machine the tab’s session is on', async () => {
    host.first.push({ is: 'unavailable' });
    inConversation(NOW, addressOf(OTHER_MACHINE, 'there' as AppSessionId));
    await go('m2-u0');
    endFarOf(() => false, (machine) => machine === TEST_MACHINE);
    expect(farOf(APP).open).not.toBeNull();
    endFarOf(() => false, (machine) => machine === OTHER_MACHINE);
    expect(farOf(APP)).toEqual(NO_FAR);
  });
});

describe('a session that started over since', () => {
  beforeEach(() => inConversation('another'));
  it('is said, with Open where the earlier conversation can be had', async () => {
    host.keep(BEFORE, talk(1, 9, 'b'));
    expect(await go('bm2-u0', { conversation: BEFORE })).toBe('said');
    expect(farOf(APP)).toMatchObject({ open: null, said: { why: 'moved-on' } });
    farOf(APP).said!.open!();
    expect(drawn()).toEqual(['bu1', 'bu2']);
    expect(farOf(APP).said).toBeNull();
  });
  it('takes the Open back, and what is held for it, with the access to the machine it was read from', async () => {
    host.keep(BEFORE, talk(1, 9, 'b'));
    expect(await go('bm2-u0', { conversation: BEFORE })).toBe('said');
    expect(farOf(APP).said!.open).not.toBeNull();
    endFarOf(() => false, (machine) => machine === OTHER_MACHINE);
    expect(farOf(APP).said).not.toBeNull();
    endFarOf(() => false, (machine) => machine === TEST_MACHINE);
    expect(farOf(APP)).toEqual(NO_FAR);
  });
  it('is offered likewise where that conversation has ended, over the present, which there is to go back to', async () => {
    host.keep(BEFORE, talk(1, 9, 'b')).ended = { at: null, title: 'Old work' };
    expect(await go('bm2-u0', { conversation: BEFORE })).toBe('said');
    farOf(APP).said!.open!();
    expect(drawn()).toEqual(['bu1', 'bu2']);
  });
  it('is said without Open where it can’t', async () => {
    expect(await go('bm2-u0', { conversation: 'elsewhere' })).toBe('said');
    expect(farOf(APP).said).toMatchObject({ why: 'moved-on', open: null });
  });
  it('is no matter where the new conversation repeats the old one', async () => {
    inConversation(NOW);
    host.first.push({ ...((await host.ask(TEST_MACHINE, { of: { conversation: NOW }, from: { around: { message: id('m2-u0') } } })) as object) } as never);
    expect(await go('m2-u0', { conversation: BEFORE })).toBe('window');
  });
});

describe('a conversation on another machine by now', () => {
  const THERE = addressOf(OTHER_MACHINE, 'there' as AppSessionId);
  it('is asked for there once, where the session is listed', async () => {
    inConversation(NOW, THERE);
    host.first.push({ is: 'unavailable' });
    expect(await go('m2-u0')).toBe('window');
    expect(host.asked.map(({ machine }) => machine)).toEqual([TEST_MACHINE, OTHER_MACHINE]);
    expect(farOf(APP).open!.window.machine).toBe(OTHER_MACHINE);
    leaveFar(APP);
    host.first.push({ is: 'unavailable' }, { is: 'unavailable' });
    expect(await go('m2-u0')).toBe('said');
    expect(host.asked).toHaveLength(4);
    expect(said()).toBe('This conversation has moved.');
  });
  it('is asked for there first where the machine named runs no MAWS, which is said only of one that nothing else lists', async () => {
    host.first.push({ is: 'no-maws' });
    expect(await go('m2-u0')).toBe('said');
    expect(said()).toBe('MAWS isn’t running on that Mac, so its conversations can’t be read from here.');
    inConversation(NOW, THERE);
    host.first.push({ is: 'no-maws' });
    expect(await go('m2-u0')).toBe('window');
    expect(farOf(APP).open!.window.machine).toBe(OTHER_MACHINE);
  });
});

describe('a machine that doesn’t serve places, or has no reading of the transcript', () => {
  const walks = (outcome: SeekResult) => {
    const seek = vi.fn(async (_: MessageUuid, progress?: (share: number | null) => void) => { progress?.(0.5); return outcome; });
    return { seek, more: { reach: { seek, stopSeek: vi.fn() } } };
  };
  it.each([['is of an older MAWS', () => { host.served = false; }], ['says so when asked', () => { host.served = null; host.first.push({ is: 'older' }); }], ['doesn’t read that folder', () => { host.first.push({ is: 'unread' }); }]] as const)('%s: the present is read back to the message', async (_, given) => {
    useTranscriptStore.getState().drop(APP);
    const { seek, more } = walks({ outcome: 'absent' });
    await present(more);
    given();
    expect(await go('m2-u0')).toBe('said');
    expect(seek).toHaveBeenCalledOnce();
    expect(useTranscriptStore.getState().entries[APP]!.reach).toMatchObject({ phase: 'missing' });
    expect(farOf(APP).open).toBeNull();
  });
  it('is walked to with the words to mark there', async () => {
    useTranscriptStore.getState().drop(APP);
    host.served = false;
    let page!: () => void;
    const early = talk(1, 9).map((event) => ({ ...event, sessionId: NOW }));
    let loaded = early.slice(28);
    const seek = vi.fn(async () => { loaded = early; page(); return { outcome: 'found' as const }; });
    await useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, onRebuild: (then) => ((page = then), () => {}), snapshot: () => Promise.resolve(loaded), reach: { seek: seek as never, stopSeek: vi.fn() } });
    expect(await go('m2-u0', { words: 'answer' })).toBe('present');
    expect(useTranscriptStore.getState().entries[APP]!.jump).toMatchObject({ focus: 'text:m2:0', place: { words: 'answer' } });
  });
  it('is said to be too old for a conversation that ended, where it serves the others', async () => {
    useSessions.setState({ records: new Map(), listed: new Map() });
    host.servedEnded = false;
    host.first.push({ is: 'unavailable' });
    expect(await go('m2-u0')).toBe('said');
    expect(said()).toBe('that Mac needs a newer MAWS for this.');
    inConversation(NOW); // one whose session is there is not to be read by this person
    host.first.push({ is: 'unavailable' });
    expect(await go('m2-u0')).toBe('said');
    expect(said()).toBe('This conversation can’t be opened.');
  });
  it('is not walked for another conversation than the present’s', async () => {
    host.served = false;
    expect(await go('m2-u0', { conversation: BEFORE })).toBe('said');
    expect(farOf(APP).said).toMatchObject({ why: 'moved-on', open: null });
  });
});
