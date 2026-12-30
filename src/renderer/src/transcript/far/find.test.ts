// RW10 P7: the search past what is loaded. What is asked and from where, one ask at a time; where a match is gone to; what
// is passed over; and what ends it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, AppSessionId, SessionId } from '@shared/graph/ids';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../../test-support/shell-stores';
import '../view/rows/Row';
import { builder } from '../model/test-events';
import { onFindArrival, type FindArrival, type FindDirection } from '../view/find-beyond';
import { setHistoryHost } from './ask';
import { findOnward } from './find';
import { goToPlace } from './go';
import { farOf, leaveFar, openFarAgent } from './store';
import { TestHost } from './test-host';
import { FarWindow } from './window';
import { TEST_MACHINE } from '../../../../../test/support/machine';

const file = scenarioFile('nine-sessions');
const APP = pageScenario(file).sessions[0]!.appId as AppSessionId;
const C = 'conversation' as SessionId;
/** Turns 1 to 20; the words are in the answers of 3, 6, 7 and 19, and in a thought of 5. */
const talk = (from: number, to: number) => {
  const b = builder();
  for (let n = 1; n <= to; n++) {
    b.turn(`u${n}`, `question ${n}`);
    if (n === 5) b.thinking('t5', 0, 'a gauge to think of');
    b.text(`m${n}`, 0, [3, 6, 7, 19].includes(n) ? `answer ${n}: the gauge, and a gauge` : `answer ${n}`);
    b.end([`u${n}`]);
  }
  const first = b.events.findIndex((event) => event.kind === 'turn.started' && event.userMessageUuid === `u${from}`);
  return b.events.slice(first).map((event) => ({ ...event, sessionId: C }));
};
let host: TestHost;
let off: () => void;

beforeEach(async () => {
  resetShellStores();
  fillStores(file);
  useLayout.getState().openSession(APP);
  useSessions.setState({ records: new Map([...useSessions.getState().records, [APP, { ...useSessions.getState().records.get(APP)!, engineSessionId: C }]]), engine: new Map() });
  host = new TestHost();
  off = setHistoryHost(host);
  host.keep(C, talk(1, 20), APP);
  await useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: () => Promise.resolve(talk(16, 20)) });
});
afterEach(() => {
  leaveFar(APP);
  off();
  useTranscriptStore.getState().drop(APP);
  vi.useRealTimers();
});
const shares: number[] = [];
const search = (direction: FindDirection = 'earlier', { words = 'gauge', source = farOf(APP).open?.window ?? null, ended = new AbortController().signal } = {}) => {
  shares.length = 0;
  return findOnward(APP, source, words, direction, (share) => shares.push(share), ended);
};
const arrivedIn = (key: string) => {
  let arrival: FindArrival | null = null;
  onFindArrival(key, (each) => (arrival = each))();
  return arrival as FindArrival | null;
};
const far = () => farOf(APP).open!.window;
const turnsOf = (window = far()) => window.held.events.flatMap((event) => (event.kind === 'user.message' ? [event.messageUuid] : []));

describe('from the present', () => {
  it('asks from the first message it draws, and opens the match in a far window with its bar at it', async () => {
    expect(await search()).toBe('there');
    expect(host.searches.map(({ ask }) => [ask.of, ask.direction, ask.from])).toEqual([
      [{ conversation: C }, 'later', { end: true }], // how the branch is marked
      [{ conversation: C }, 'earlier', { branch: 'b1', place: { message: 'u16' } }],
    ]);
    expect(turnsOf()).toContain('u7');
    expect(arrivedIn(far().key)).toMatchObject({ words: 'gauge', at: { turnId: expect.anything(), nth: 1, scope: 'text', row: 'text:m7:0' }, keyboard: false });
    expect(farOf(APP).open!.landing).toMatchObject({ message: 'm7-u0', found: { target: 'text:m7:0' } });
  });

  it('goes on ask by ask, telling the share searched, with never two at once', async () => {
    host.findStep = 5;
    expect(await search()).toBe('there');
    expect(host.searches.length).toBeGreaterThan(4);
    expect(host.atOnce).toBe(1);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
    expect(new Set(shares).size).toBe(shares.length);
  });

  it('finds none where nothing before matches', async () => {
    expect(await search('earlier', { words: 'gyroscope' })).toBe('none');
    expect(farOf(APP).open).toBeNull();
    expect(shares.at(-1)).toBe(1);
  });

  it('goes on from the end, past what it holds, where its first message was taken back', async () => {
    host.firstFinds.push({ is: 'searched', conversation: C, branch: 'b1', match: null, share: 1, next: 'end' as never, done: true }, { is: 'gone', why: 'rewound' });
    expect(await search()).toBe('there');
    expect(turnsOf()).toContain('u7');
  });
});

describe('what the rows do not show', () => {
  it('is passed over in the same press', async () => {
    host.turns = 1;
    await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, message: 'u6' as never } });
    expect(turnsOf()).toEqual(['u6']);
    expect(await search()).toBe('there'); // over the thought in turn 5
    expect(turnsOf()).toEqual(['u3']);
    expect(host.asked.map(({ ask }) => Object.keys(ask.from)[0])).toEqual(['around', 'on', 'on']);
    await vi.waitFor(() => expect(Object.keys(useTranscriptStore.getState().entries).filter((key) => key.startsWith('history:'))).toEqual([far().key]));
  });
});

describe('from a far window', () => {
  const at = (message: string) => goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, message: message as never } });
  it('asks on from its edge, either way', async () => {
    await at('u10');
    const { before, after } = far().held;
    expect(await search('earlier')).toBe('there');
    expect(host.searches.at(-1)!.ask).toMatchObject({ direction: 'earlier', from: { branch: 'b1', edge: before } });
    expect(turnsOf()).toContain('u7');
    await at('u10');
    expect(await search('later')).toBe('there');
    expect(host.searches.at(-1)!.ask).toMatchObject({ direction: 'later', from: { branch: 'b1', edge: after } });
  });

  it('is the present again at a match the present draws, whose bar has it', async () => {
    await at('u10');
    expect(await search('later')).toBe('there');
    expect(farOf(APP).open).toBeNull();
    expect(arrivedIn(APP)).toMatchObject({ at: { row: 'text:m19:0', nth: 0 } });
  });

  it('ends where nothing is before it, with nothing asked', async () => {
    await at('u1');
    expect(await search()).toBe('none');
    expect(host.searches).toEqual([]);
  });

  it('begins again at its edge’s message where the branch is read otherwise now', async () => {
    await at('u10');
    host.restart();
    expect(await search()).toBe('there');
    expect(host.searches.map(({ ask }) => Object.keys(ask.from).join())).toEqual(['branch,edge', 'end', 'branch,place']);
    expect(turnsOf()).toContain('u7');
  });

  it('searches an agent’s transcript in that transcript, over the window it was opened from', async () => {
    const agent = 'agent-1' as AgentId;
    host.conversations.get(C)!.agents.set(agent, talk(1, 9));
    await at('u10');
    const heard = await host.ask('m', { of: { conversation: C }, agent, from: { end: true } });
    openFarAgent(APP, new FarWindow(TEST_MACHINE, heard as never, { agent }), 'Reader');
    expect(await search('earlier', { source: farOf(APP).agent!.window })).toBe('there');
    expect(host.searches.at(-1)!.ask.agent).toBe(agent);
    expect(farOf(APP).agent).toMatchObject({ title: 'Reader', landing: { message: 'm7-u0' } });
    expect(farOf(APP).agent!.window.agentId).toBe(agent);
    expect(farOf(APP).open).not.toBeNull();
  });

  it('finds a word deep in a text too long to come whole, where it is', async () => {
    const b = builder();
    b.turn('long', `${'filler '.repeat(400)}gauge ${'filler '.repeat(400)}gauge ${'filler '.repeat(400)}`);
    b.end(['long']);
    host.keep(C, [...talk(1, 2), ...b.events, ...talk(3, 20)] as never, APP);
    host.textBound = 1000;
    host.turns = 1;
    await at('u3');
    leaveFar(APP);
    await at('u2');
    expect(await search('later')).toBe('there');
    expect(arrivedIn(far().key)?.at).toMatchObject({ row: 'user:long', nth: 0 });
    const [first] = far().held.pieces.values();
    expect(first!.from).toBeGreaterThan(0);
    expect(await search('later')).toBe('there');
    expect([...far().held.pieces.values()][0]!.from).toBeGreaterThan(first!.to);
  });
});

describe('what ends it', () => {
  it('is not asking on, once it is called off', async () => {
    host.findStep = 5;
    host.findDelayMs = 120;
    const ended = new AbortController();
    const search1 = search('earlier', { ended: ended.signal });
    await vi.waitFor(() => expect(host.searches.length).toBe(3));
    ended.abort();
    expect(await search1).toBe('stopped');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(host.searches.length).toBe(3);
    expect(farOf(APP).open).toBeNull();
  });

  it('new words wait for the ask still under way', async () => {
    host.findDelayMs = 10;
    const ended = new AbortController();
    const old = search('earlier', { ended: ended.signal });
    await vi.waitFor(() => expect(host.searches.length).toBe(1));
    ended.abort();
    expect(await Promise.all([old, search('earlier', { words: 'answer 4' })])).toEqual(['stopped', 'there']);
    expect(host.atOnce).toBe(1);
    expect(turnsOf()).toContain('u4');
  });

  it('is a machine that doesn’t answer, by name', async () => {
    host.cut();
    expect(await search()).toEqual({ away: expect.any(String) });
  });

  it('is a machine that can’t look: known, or told by its answer', async () => {
    host.found = false;
    expect(await search()).toBe('unserved');
    expect(host.searches).toEqual([]);
    host.found = null;
    for (const is of ['older', 'unavailable', 'unread'] as const) {
      host.firstFinds.push({ is });
      expect(await search()).toBe('unserved');
    }
  });

  it('is another place gone to meanwhile', async () => {
    host.findDelayMs = 10;
    const old = search();
    await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, message: 'u2' as never } });
    expect(await old).toBe('stopped');
    expect(turnsOf()).toContain('u2');
  });
});
