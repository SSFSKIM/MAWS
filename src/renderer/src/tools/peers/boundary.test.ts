// The boundary every send to a peer goes through (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §8, §10; M3's
// "the boundary" and "no take-over from the panel"): over the real ports a peer's record and lane A state choose
// (`sendToSession`, `controls-for.ts`), a fake client underneath, and the folder read for a second caller.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { consentMessage } from '@shared/engine/arrival';
import { neutraliseGrant } from '@shared/engine/grant';
import type { AppSessionId } from '@shared/graph/ids';
import type { Peer } from '@shared/peers/model';
import { record, status } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { expectNoGrantSent } from '../../../../../test/support/grant-readers';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { laneACatalog, laneAState } from '../../lane-a/test-support/lane-a-state';
import { resetLaneAWatches } from '../../lane-a/watches';
import { resetStops } from '../../lane-b/stop-act';
import { useNotices } from '../../stores/notices';
import { resetQueueStore } from '../../stores/queue';
import { applyLaneAState, holdPendingSend, resetLaneAStore, useLaneA } from '../../stores/lane-a';
import { useSessions } from '../../stores/sessions';
import { PEERS_COPY } from './copy';
import { routeOf, sendToPeer, stopPeer } from './boundary';

const HELPER = at('app-helper' as AppSessionId);
const peer = (over: Partial<Peer> = {}): Peer => ({
  target: HELPER, machine: TEST_MACHINE, alias: 'helper', worksOn: '', state: 'working', released: false, thread: true, local: true, sameMachine: true, firstJoined: null, spawned: 0, ...over,
});
const UUID = '11111111-1111-4111-8111-111111111111';
const terminal = { kind: 'terminal', pid: 4242 } as const;

// helper as a terminal's session its bridge drives: lane A's port, with the bridge's catalog
function bridged() {
  useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: terminal })]]), engine: new Map() });
  applyLaneAState(HELPER, laneAState(HELPER));
  useLaneA.setState((s) => ({ catalogs: new Map(s.catalogs).set(HELPER, laneACatalog()) }));
}
// helper as a session MAWS runs, ready: lane B's port
function maws() {
  useSessions.setState({ records: new Map([[HELPER, record(HELPER)]]), engine: new Map() });
  useSessions.getState().applyStatus({ appSessionId: HELPER, status: status(HELPER) }, TEST_MACHINE);
}
const done = { state: 'done', result: { queued: true, id: 'op-1' } };
const client = () => fakeClient({ 'laneA.send': { key: null, state: 'entered', uuid: UUID }, 'laneA.compact': done, 'laneA.command': done, 'laneA.catalog': laneACatalog(), 'session.send': { disposition: 'sent', queueId: 'q', messageUuid: UUID }, 'session.queue.list': { entries: [], paused: false }, 'session.acquire': { status: 'ready', appSessionId: HELPER, launched: true, joined: false } });
const launched = (fake: ReturnType<typeof client>) => fake.calls.filter((call) => ['invoke session.acquire', 'invoke session.start', 'invoke session.launch', 'invoke session.takeOver', 'invoke session.send'].includes(call));

beforeEach(() => {
  resetLaneAStore();
  resetLaneAWatches();
  resetQueueStore();
  useSessions.setState({ records: new Map(), engine: new Map(), digests: new Map(), listed: new Map() });
});

describe('the boundary', () => {
  it('neutralises a consent sentence before it reaches the port, so it reads as plain words', async () => {
    bridged();
    const fake = client();
    const sentence = consentMessage('command', 'make build');
    expect(neutraliseGrant(sentence)).not.toBe(sentence);
    expect(await sendToPeer(peer(), sentence, undefined, fake.client)).toEqual({ state: 'sent' });
    expect(fake.invoked('laneA.send')).toEqual([{ appSessionId: HELPER, text: neutraliseGrant(sentence) }]);
    expectNoGrantSent((fake.invoked('laneA.send')[0] as { text: string }).text);
  });

  it('on a lane A port: /compact compacts the peer, a command it runs itself goes by its command path, /model sends nothing and names the control', async () => {
    bridged();
    const fake = client();
    expect(await sendToPeer(peer(), '/compact', undefined, fake.client)).toEqual({ state: 'sent' });
    expect(fake.invoked('laneA.compact')).toEqual([{ appSessionId: HELPER }]);
    expect(await sendToPeer(peer(), '/rename tidy', undefined, fake.client)).toEqual({ state: 'sent' });
    expect(fake.invoked('laneA.command')).toEqual([{ appSessionId: HELPER, name: 'rename', args: 'tidy' }]);
    expect(await sendToPeer(peer(), '/model', undefined, fake.client)).toEqual({ state: 'refused', words: 'Use the model control', chooser: true });
    expect(fake.invoked('laneA.send')).toEqual([]);
    expect(fake.invoked('laneA.compact')).toHaveLength(1);
  });

  // the review's finding 8: the tab opens bare /mcp as its MCP chooser; its argument forms run as commands
  it('on a lane A port: bare /mcp sends nothing and names the control with Open in tab; /mcp with a verb runs', async () => {
    bridged();
    const fake = client();
    expect(await sendToPeer(peer(), '/mcp', undefined, fake.client)).toEqual({ state: 'refused', words: 'Use the mcp control', chooser: true });
    expect(fake.calls.filter((call) => call.startsWith('invoke laneA.'))).toEqual([]);
    expect(await sendToPeer(peer(), '/mcp enable docs', undefined, fake.client)).toEqual({ state: 'sent' });
    expect(fake.invoked('laneA.command')).toEqual([{ appSessionId: HELPER, name: 'mcp', args: 'enable docs' }]);
  });

  it('on a lane B port, sends /compact as the tab’s composer does', async () => {
    maws();
    const fake = client();
    expect(await sendToPeer(peer({ thread: false }), '/compact', undefined, fake.client)).toEqual({ state: 'sent' });
    expect(fake.invoked('session.send')).toEqual([{ appSessionId: HELPER, content: '/compact' }]);
  });

  it('sends nothing and wakes nothing for /compact to a stopped thread of this Mac, decided before any dispatch', async () => {
    useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' } })]]), engine: new Map() });
    const fake = client();
    expect(routeOf(peer({ state: 'stopped' }))).toEqual({ kind: 'wake' });
    expect(await sendToPeer(peer({ state: 'stopped' }), '/compact', undefined, fake.client)).toEqual({ state: 'refused', words: PEERS_COPY.stoppedCommand });
    expect(fake.calls.filter((call) => call.startsWith('invoke'))).toEqual([]);
  });

  it('says Stopped on its machine for a stopped thread of another machine, and sends nothing', async () => {
    const fake = client();
    const far = peer({ local: false, machine: 'other-machine-ref' as Peer['machine'], target: 'other-machine-ref/eng-far' as AppSessionId });
    expect(await sendToPeer(far, 'hello', undefined, fake.client)).toMatchObject({ state: 'refused', words: expect.stringMatching(/^Stopped on /) });
    expect(fake.calls.filter((call) => call.startsWith('invoke'))).toEqual([]);
  });
});

describe('no take-over from the panel', () => {
  it('starts no engine for a thread the panel shows running whose process has just ended, and answers it as stopped', async () => {
    maws(); // the panel read it running: MAWS had taken it over in its tab
    const shown = peer();
    expect(routeOf(shown)).toEqual({ kind: 'port', thread: true });
    const fake = client();
    const pending = sendToPeer(shown, 'carry on', undefined, fake.client);
    // its process ends while the send reads the queue, with no listing read in between
    useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' } })]]) });
    useSessions.getState().applyStatus({ appSessionId: HELPER, status: status(HELPER, { process: 'exited' }) }, TEST_MACHINE);
    expect(await pending).toEqual({ state: 'refused', words: PEERS_COPY.stopped });
    expect(launched(fake)).toEqual([]);
  });

  it('starts none for the Send again of a message refused late, after the peer stopped', async () => {
    bridged();
    holdPendingSend(HELPER, { writer: 'w', seq: 1 }, 'carry on');
    const line = useLaneA.getState().pendingSends.get(HELPER)![0]!;
    // the bridge went with the process; the record lost its holder
    applyLaneAState(HELPER, laneAState(HELPER, { bridge: 'none' }));
    useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' } })]]) });
    const fake = client();
    expect(await sendToPeer(peer(), line.text, line, fake.client)).toEqual({ state: 'refused', words: PEERS_COPY.stopped });
    expect(launched(fake)).toEqual([]);
    expect(fake.invoked('laneA.send')).toEqual([]);
  });
});

// the review's finding 7: the panel's Stop is followed as the tab's is (lane-b/stop-act.ts)
describe('Stop', () => {
  afterEach(() => resetStops());

  it('makes one Stop while one is out, and says a failed one', async () => {
    maws();
    useNotices.setState({ notices: [] });
    const fake = fakeClient({ 'session.queue.list': { entries: [], paused: false } }); // session.interrupt waits
    stopPeer(peer({ thread: false }), fake.client);
    stopPeer(peer({ thread: false }), fake.client);
    await Promise.resolve();
    expect(fake.invoked('session.interrupt')).toHaveLength(1);
    await fake.fail('session.interrupt', 'no engine');
    expect(useNotices.getState().notices.map((notice) => notice.text)).toEqual(['Not stopped: no engine']);
  });
});

describe('the folder', () => {
  // The boundary is the one caller of a port or the wake in the tool's folder (M3's Decisions).
  it('calls a port, a send seam or the wake only from boundary.ts', () => {
    const dir = __dirname;
    const callers = readdirSync(dir)
      .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== 'boundary.ts')
      .filter((file) => /\b(sendToSession|sessionControls|compactSession|sendHumanPrompt|sendWithoutAcquiring|dispatchHumanPrompt)\b|peers\.wake|\.send\(|\.interrupt\(/.test(readFileSync(join(dir, file), 'utf8')));
    expect(callers).toEqual([]);
  });
});
