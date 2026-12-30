// RW10 P7: the search past what is loaded. What is asked and from where, one ask at a time; where a match is gone to; what
// is passed over; and what ends it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { lightOf } from '@shared/graph/light-event';
import { HistoryFindAnswerSchema, pieceText, type HistoryEdge } from '@shared/graph/history-place';
import type { AgentId, AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../../test-support/shell-stores';
import '../view/rows/Row';
import { builder } from '../model/test-events';
import { messageOf } from '../model/said';
import { onFindArrival, type FindArrival, type FindDirection } from '../view/find-beyond';
import { setHistoryHost } from './ask';
import { findOnward } from './find';
import { goToPlace } from './go';
import { farOf, leaveFar, openFar, openFarAgent } from './store';
import { TestHost } from './test-host';
import { FarWindow } from './window';
import { PageCache } from '../../../../engine-host/fs/page-cache';
import { Places } from '../../../../engine-host/fs/places';
import { MemoryFileReader } from '../../../../../test/support/memory-reader';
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

  it('asks from where the loaded part of a launch begins, and passes over nothing it holds only as a witness', async () => {
    const events = talk(1, 20);
    const begins = events.find((event) => event.kind === 'assistant.block.complete' && event.apiMessageId === 'm16')!; // in the middle of its turn
    await useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events), from: () => ({ seq: begins.seq!, idx: 0 }) });
    expect(await search()).toBe('there');
    expect(host.searches.map(({ ask }) => ask.from)).toContainEqual({ branch: 'b1', place: { message: 'm16-u0', block: 0 } });
    expect(turnsOf()).toContain('u7');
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

/** Turn u11 whose one reply says the words in each of its three blocks, among turns that don't. */
const inBlocks = () => {
  const b = builder();
  b.turn('u11', 'question 11');
  for (let block = 0; block < 3; block++) b.text('m11', block, `part ${block}: a sextant`, { messageUuid: 'm11' as MessageUuid });
  b.end(['u11']);
  const ids = b.events.map((event) => ({ ...event, id: `b-${event.id}` as EventId, sessionId: C }));
  return [...talk(1, 10), ...ids, ...talk(12, 20)];
};
const firstOf = (list: SessionEvent[], block: number) => list.findIndex((event) => event.kind === 'assistant.block.complete' && event.apiMessageId === 'm11' && event.blockIndex === block);
/** The far window over the events `[from, to)`, as an answer cut inside a turn brings it. */
const cutAt = (from: number, to: number) => {
  const { events, branch } = host.conversations.get(C)!;
  const window = new FarWindow(TEST_MACHINE, { is: 'window', conversation: C, branch: `b${branch}`, events: events.slice(from, to), before: String(from) as HistoryEdge, after: String(to) as HistoryEdge, end: false, session: { is: 'there', appSessionId: APP } });
  openFar(APP, window, null);
  return useTranscriptStore.getState().attach(window.key, window);
};
const targetIn = () => arrivedIn(far().key)?.at.target;

describe('a message held in part', () => {
  it.each(['as it was read', 'after the machine lost its reading'])('has its other blocks still to find, %s', async (when) => {
    const events = inBlocks();
    host.keep(C, events, APP);
    host.turns = 1;
    await cutAt(firstOf(events, 1), firstOf(events, 2));
    if (when !== 'as it was read') host.restart();
    expect(await search('earlier', { words: 'sextant' })).toBe('there');
    expect(targetIn()).toBe('text:m11:0');
    await cutAt(firstOf(events, 1), firstOf(events, 2));
    if (when !== 'as it was read') host.restart();
    expect(await search('later', { words: 'sextant' })).toBe('there');
    expect(targetIn()).toBe('text:m11:2');
  });

  it('searches the undrawn part of a light turn, including whole blocks before its last unread block', async () => {
    const b = builder();
    b.turn('start');
    b.text('early', 0, 'a sextant');
    b.text('long', 0, 'word '.repeat(200));
    b.text('tail', 0, 'the part in view');
    b.end(['start']);
    const { events } = host.keep(C, b.events, APP);
    useTranscriptStore.getState().drop(APP);
    await useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: async () => events.map(event => lightOf(event)) });
    const rows = useTranscriptStore.getState().entries[APP]!.rows.map(row => row.id);
    expect(rows).toContain('text:tail:0');
    expect(rows).not.toContain('text:early:0');
    expect(await search('earlier', { words: 'sextant' })).toBe('there');
    expect(host.searches.at(-1)!.ask.from).toEqual({ branch: 'b1', place: { message: 'tail-u0', block: 0 } });
    expect(targetIn()).toBe('text:early:0');
  });

  it('is looked for from the block the present begins at', async () => {
    const events = inBlocks();
    host.keep(C, events, APP);
    useTranscriptStore.getState().drop(APP);
    await useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events.slice(firstOf(events, 1))) });
    expect(await search('earlier', { words: 'sextant' })).toBe('there');
    expect(host.searches.at(-1)!.ask.from).toEqual({ branch: 'b1', place: { message: 'm11', block: 1 } });
    expect(targetIn()).toBe('text:m11:0');
  });

  it.each(['earlier', 'later'] as const)('is gone on in from the very character it is cut at, once the machine lost its reading: %s', async (direction) => {
    const b = builder();
    const filler = (n: number) => Array.from({ length: 60 }, (_, i) => `word ${n}.${i}`).join(' ');
    b.turn('long', Array.from({ length: 12 }, (_, n) => `${filler(n)} gauge ${n}`).join(' '));
    b.end(['long']);
    host.keep(C, [...talk(1, 2), ...b.events.map((event) => ({ ...event, id: `long-${event.id}` as EventId })), ...talk(3, 20)], APP);
    host.textBound = 1500;
    host.turns = 1;
    await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, message: 'long' as MessageUuid, words: 'word 6.30' } });
    const [held] = far().held.pieces.values();
    const text = pieceText(host.conversations.get(C)!.events.find((event) => event.kind === 'user.message' && event.messageUuid === 'long')!)!;
    const said = [...text.matchAll(/gauge/g)].map(({ index }) => index);
    const wanted = direction === 'earlier' ? said.findLast((at) => at < held!.from)! : said.find((at) => at >= held!.to)!;
    host.restart();
    expect(await search(direction)).toBe('there');
    const [now] = far().held.pieces.values();
    const drawn = arrivedIn(far().key)!.at;
    const here = said.filter((at) => at >= now!.from && at + 5 <= now!.to);
    expect(here[drawn.nth]).toBe(wanted);
  });

  it('is passed over where it is held, after the machine lost its reading', async () => {
    await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, message: 'u7' as MessageUuid } });
    expect(turnsOf()).toEqual(['u6', 'u7']);
    host.restart();
    expect(await search()).toBe('there');
    expect(turnsOf()).toContain('u3');
  });
});

describe('what the engine or an agent said', () => {
  const said = (kind: 'open' | 'loose', what: (b: ReturnType<typeof builder>) => void) => {
    const b = builder();
    b.turn('u11', 'question 11');
    if (kind === 'loose') b.end(['u11']);
    what(b);
    if (kind === 'open') b.end(['u11']);
    return [...talk(1, 10), ...b.events.map((event) => ({ ...event, id: (/^e\d/.test(event.id) ? `s-${event.id}` : event.id) as EventId, sessionId: C })), ...talk(12, 20)];
  };
  const task = (n: number, summary: string) => ({ class: 'task' as const, taskId: `task-${n}`, toolUseId: null, runId: `run-${n}`, outcome: 'completed' as const, summary, durationMs: null, outputFile: null, detail: null });
  const notice = (b: ReturnType<typeof builder>, n: number, summary: string) => b.emit('user.message', { messageUuid: `n${n}` as MessageUuid, content: summary, isReplay: false, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [task(n, summary)] });
  const agents = (b: ReturnType<typeof builder>) => {
    b.emit('user.message', { messageUuid: 'carrier' as MessageUuid, content: 'envelope', isReplay: false, isSynthetic: true, origin: 'peer', bash: null }, { id: 'carrier' });
    b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as AgentId, toAgentId: null, text: 'the sextant is set', task: 'Survey', toolName: 'SendUserMessage' }, { id: 'carrier#1' });
  };
  const peers = (b: ReturnType<typeof builder>) => {
    b.emit('user.message', { messageUuid: 'peer' as MessageUuid, content: 'envelope', isReplay: false, isSynthetic: true, origin: 'peer', bash: null });
    b.emit('peer.message', { messageUuid: 'peer' as MessageUuid, from: 'harbor', fromSession: null, fromName: 'harbor', fromMode: null, fromPlugin: null, hopChain: [], text: 'the sextant is set', midTurn: true, lineage: 'peer', replyable: false });
  };
  const match = (events: SessionEvent[], message: string) => {
    host.keep(C, events, APP);
    const at = events.findIndex((event) => messageOf(event) === message);
    host.firstFinds.push({ is: 'searched', conversation: C, branch: 'b1', match: null, share: 1, next: 'end' as HistoryEdge, done: true }, {
      is: 'searched', conversation: C, branch: 'b1', share: 0.5, next: String(at) as HistoryEdge, done: false,
      match: { conversation: C, message: message as MessageUuid, words: 'sextant', start: 4, end: 11, source: { from: 4, to: 11 }, edge: String(at) as HistoryEdge },
    });
  };
  it.each([
    ['a notice, and not the one beside it', 'open', (b) => { notice(b, 1, 'the sextant is set'); notice(b, 2, 'the sextant again'); }, 'n1', 'notice:run-1'],
    ['a notice that came between two turns', 'loose', (b) => notice(b, 1, 'the sextant is set'), 'n1', 'notice:run-1'],
    ['a subagent’s words, beside what carried them', 'open', agents, 'carrier', 'relayed:carrier#1'],
    ['a subagent’s words between two turns', 'loose', agents, 'carrier', 'relayed:carrier#1'],
    ['a subagent’s words that name the row they came from', 'open', (b) => b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as AgentId, toAgentId: null, text: 'the sextant is set', task: 'Survey', toolName: 'SendUserMessage', ...({ sourceUuid: 'row' } as object) }, { id: 'relay' }), 'row', 'relayed:relay'],
    ['another session’s message', 'open', peers, 'peer', /^agentmsg:s-/],
  ] as [string, 'open' | 'loose', (b: ReturnType<typeof builder>) => void, string, string | RegExp][])('is found: %s', async (_, kind, what, message, row) => {
    match(said(kind, what), message);
    expect(await search('earlier', { words: 'sextant' })).toBe('there');
    if (typeof row === 'string') expect(targetIn()).toBe(row);
    else expect(targetIn()).toMatch(row);
  });
});

describe('from a real history.find answer to the row that draws it', () => {
  const user = (content: string) => ({ type: 'user', uuid: 'u', parentUuid: null, cwd: '/work', message: { role: 'user', content } });
  const read = (...rows: object[]) => {
    const file = new MemoryFileReader(rows.map(row => JSON.stringify(row) + '\n').join(''));
    const places = new Places(120000);
    const source = {
      conversation: C, appSessionId: APP, path: file.path, open: () => file,
      options: { sessionId: C, appSessionId: APP, agent: null, holders: () => 1, cache: new PageCache(1024 * 1024) },
    };
    host.ask = (_, ask) => places.window({ ...ask, maxBytes: 8192 }, source);
    host.find = async (_, ask) => HistoryFindAnswerSchema.parse(await places.find(ask, source));
    return () => places.stop();
  };

  it.each(['SendMessage', 'MessageAgent', 'SpawnThread'])('lands on the sibling tool.use row of a %s block', async (name) => {
    const input = name === 'SpawnThread' ? { prompt: 'the sextant' } : { to: 'parent', message: 'the sextant' };
    const stop = read(user('start'), { type: 'assistant', uuid: 'reply', parentUuid: 'u', message: { role: 'assistant', id: 'api', content: [
      { type: 'tool_use', name, id: 'one', input },
      { type: 'tool_use', name, id: 'two', input },
    ] } });
    try {
      expect(await search('earlier', { words: 'sextant' })).toBe('there');
      const call = far().held.events.find(event => event.kind === 'tool.use' && event.toolUseId === 'two')!;
      expect(targetIn()).toBe(`agentmsg:${call.id}`);
    } finally {
      stop();
    }
  });

  it('finds a formatted word straddling the raw edge of the page', async () => {
    const around = { around: { message: 'u' as MessageUuid } };
    const filler = 'x'.repeat(40000);
    const probe = read(user(filler));
    const first = await host.ask(TEST_MACHINE, { of: { conversation: C }, from: around });
    probe();
    if (first.is !== 'window') throw Error(first.is);
    const cut = first.pieces![0]!.to;
    const stop = read(user(filler.slice(0, cut - 7) + ' **needle** ' + filler.slice(cut + 5)));
    try {
      await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, ...around.around } });
      await useTranscriptStore.getState().attach(far().key, far());
      expect(pieceText(far().held.events.at(-1)!)).toMatch(/\*\*need$/);
      expect(await search('later', { words: 'needle' })).toBe('there');
      expect(targetIn()).toBe('user:u');
      expect(await search('later', { words: 'needle' })).toBe('none');
    } finally {
      stop();
    }
  });
});

describe('over an ended conversation', () => {
  it('stays in what was read of it, though the tab still names it', async () => {
    host.conversations.get(C)!.ended = { at: null, title: 'Old work' };
    await goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, message: 'u10' as MessageUuid } });
    expect(await search('later')).toBe('there');
    expect(farOf(APP).open).not.toBeNull();
    expect(targetIn()).toBe('text:m19:0');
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
