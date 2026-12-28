// RW6: the rows a press says its window was given (./rows.ts), from the stores that hold them for each kind of session.
import type { JsonObject, SessionMessage } from 'desk-hub/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { ROWS_MAX } from '@shared/ipc/schema/intent';
import { addressOf } from '@shared/machine/address';
import { remoteRow } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { holdRemoteTranscript, remoteTranscriptOf, resetRemoteTranscripts } from '../lane-a/remote-source';
import { Chain, SESSION } from '../lane-a/test-support/chain-rows';
import { settle } from '../lane-a/test-support/fake-plane';
import { resetLaneAWatches } from '../lane-a/watches';
import { resetRemoteLaneBStore } from '../lane-b/remote-session';
import { resetLaneAStore } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore, type TranscriptEntry } from '../stores/transcript';
import { applyEvents, createState } from '../transcript/model/reduce';
import { builder, parent, uuid, type Builder } from '../transcript/model/test-events';
import { rowsGiven } from './rows';

const APP = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
const TERMINAL = addressOf(OTHER_MACHINE, SESSION as AppSessionId);
const { attached } = useTranscriptStore.getState();

beforeEach(() => {
  resetLaneAStore();
  resetLaneAWatches();
  resetRemoteTranscripts();
  resetRemoteLaneBStore();
  const row = (id: AppSessionId, bare: string, over: object = {}) => [id, { ...remoteRow(OTHER_MACHINE, bare, over), appId: id }] as const;
  useSessions.setState({ records: new Map(), listedMachines: new Set([OTHER_MACHINE]), listed: new Map([row(APP, 'app-r'), row(TERMINAL, SESSION, { lane: 'A' })]) });
  useTranscriptStore.setState({ entries: {}, attached });
});
afterEach(() => {
  resetRemoteTranscripts();
  resetLaneAWatches();
  useTranscriptStore.setState({ entries: {}, attached });
});

/** This window has `b`'s events as the conversation of `id`, and follows those of `followed`. */
function holds(id: AppSessionId, b: Builder, followed: AppSessionId[] = [id], phase = 'live') {
  const entry = { phase, rows: [], state: applyEvents(createState(null, null), b.events) } as unknown as TranscriptEntry;
  useTranscriptStore.setState((s) => ({ entries: { ...s.entries, [id]: entry }, attached: (key) => followed.includes(key as AppSessionId) }));
}

describe('of a session MAWS runs on another machine', () => {
  // the defect: the last row is one nothing is drawn for (a reminder, a tool's result), and every message of its asks
  it('are every row its events name, a row that is not drawn among them, and none of a subagent’s', () => {
    const b = builder();
    b.turn('asked');
    b.toolUse('t-1', 'Agent', {});
    b.emit('assistant.block.complete', { messageUuid: uuid('agents-own'), apiMessageId: 'a' as never, blockIndex: 0, block: { type: 'text', text: 'x' }, model: 'm', supersedes: [], aborted: false, userMessageUuids: [] }, { parentToolUseId: parent('t-1') });
    b.result('t-1', 'done');
    b.end(['asked']);
    b.emit('user.message', { messageUuid: uuid('unseen'), content: '<system-reminder>x</system-reminder>', isReplay: false, isSynthetic: true, origin: null, bash: null } as never);
    holds(APP, b);
    expect(rowsGiven(APP)).toEqual(['asked', 'msg-t-1-u0', 't-1-result', 'unseen']);
  });

  // the defect: the page of older rows, read after the newest, is taken for the newest
  it('are the newest by their time, whatever came last', () => {
    const [b, older] = [builder('2026-12-28T10:00:00.000Z'), builder('2026-12-27T10:00:00.000Z')];
    b.turn('newest');
    for (let i = 0; i < ROWS_MAX; i += 1) older.emit('user.message', { messageUuid: uuid(`o-${i}`), content: 'x', isReplay: false, isSynthetic: true, origin: null, bash: null } as never, { id: `o-${i}` });
    b.events.push(...older.events);
    holds(APP, b);
    expect(rowsGiven(APP)!.at(-1)).toBe('newest');
  });

  // the defect: a long conversation is refused by the contract, or its newest row falls out
  it('are the last ones of a long conversation, wherever the newest stands', () => {
    const b = builder();
    for (let i = 0; i < ROWS_MAX + 20; i += 1) {
      b.turn(`u-${i}`);
      b.end([`u-${i}`]);
    }
    b.emit('user.message', { messageUuid: uuid('newest'), content: 'x', isReplay: false, isSynthetic: true, origin: null, bash: null } as never);
    holds(APP, b);
    const rows = rowsGiven(APP)!;
    expect([rows.length, rows.at(-1), rows.includes(`u-${ROWS_MAX + 19}`), rows.includes('u-0')]).toEqual([ROWS_MAX, 'newest', true, false]);
  });

  // the defect: "it is empty" said of a conversation this window has not read, or follows no more
  it('are none for an empty conversation it has, and nothing is said of one it hasn’t, reads yet, or follows no more', () => {
    expect(rowsGiven(APP)).toBeNull();
    holds(APP, builder());
    expect(rowsGiven(APP)).toEqual([]);
    holds(APP, builder(), [APP], 'hydrating');
    expect(rowsGiven(APP)).toBeNull();
    const b = builder();
    b.turn('u-1');
    holds(APP, b, []);
    expect(rowsGiven(APP)).toBeNull();
  });
});

it('of this Mac’s own session nothing is said', () => {
  const own = at('app-s' as AppSessionId);
  const b = builder();
  b.turn('u-1');
  holds(own, b);
  expect(rowsGiven(own)).toBeNull();
});

describe('of a terminal session on another machine', () => {
  const message = (kind: string, body: unknown, n: number): SessionMessage => ({ project: 'p', machine: OTHER_MACHINE, session: SESSION, kind, sub: 'up-1', n, body }) as SessionMessage;
  const snapshot = (rows: JsonObject[]) => message('snapshot', { rows: [...rows].reverse(), more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true, launch: 'L1' }, streaming: [] }, 0);

  // the defect: read from what is drawn, or by a transcript made for the question, which opens a watch
  it('are what its open transcript was sent, drawn or not; nothing before its first rows, and none is made to ask', async () => {
    expect(rowsGiven(TERMINAL)).toBeNull();
    const fake = fakeClient({ 'laneA.watch': { watch: 'w1' }, 'laneA.read': { ok: false, code: 'unsupported', message: 'no' } });
    const release = holdRemoteTranscript(TERMINAL, remoteTranscriptOf(TERMINAL, fake.client));
    await settle();
    expect(rowsGiven(TERMINAL)).toBeNull();
    const plane = (messages: SessionMessage[]) => fake.event('laneA.plane', { appSessionId: TERMINAL, watch: 'w1', messages }, OTHER_MACHINE);
    plane([snapshot([])]);
    expect(rowsGiven(TERMINAL)).toEqual([]);
    const c = new Chain('c4a1e000', 'sminos');
    c.prompt('List the files.');
    const last = { ...c.rows[0]!, type: 'progress', uuid: 'never-drawn' } as JsonObject;
    plane([message('row', { row: c.rows[0], agentId: null }, 1), message('row', { row: last, agentId: null }, 2)]);
    expect(rowsGiven(TERMINAL)).toEqual([c.rows[0]!.uuid, 'never-drawn']);
    release();
    expect(rowsGiven(TERMINAL)).toBeNull();
  });
});
