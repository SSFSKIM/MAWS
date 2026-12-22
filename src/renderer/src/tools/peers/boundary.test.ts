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
import { receiptOf, routeOf, sendToPeer, stopPeer } from './boundary';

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
const RECORDED = { outcome: 'pending', words: 'recorded thismac/human:13 for helper; the endpoint decides its delivery', id: 'ebd5fd84' };
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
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
  it('on a lane A port: bare /mcp sends nothing and names the control with Go to session; /mcp with a verb runs', async () => {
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

// M4: a stopped thread of this Mac, woken through sminos by main's check (§9; M4's table)
describe('the wake', () => {
  const stopped = () => useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' } })]]), engine: new Map() });
  const shown = () => peer({ state: 'stopped' });

  it('asks main to wake it by its target with the neutralised words, never a port, and shows the message as recorded with its id', async () => {
    stopped();
    const fake = client();
    const sentence = consentMessage('command', 'make build');
    const sending = sendToPeer(shown(), sentence, undefined, fake.client);
    await settled();
    expect(fake.invoked('peers.wake')).toEqual([{ appSessionId: HELPER, session: `eng-${HELPER}`, text: neutraliseGrant(sentence) }]);
    expectNoGrantSent((fake.invoked('peers.wake')[0] as { text: string }).text);
    await fake.reply('peers.wake', RECORDED);
    expect(await sending).toEqual({ state: 'pending', key: { message: 'ebd5fd84' } });
    expect(launched(fake)).toEqual([]);
    expect(fake.invoked('laneA.send')).toEqual([]);
  });

  it('gives each outcome its words: held with sminos’s reason, refused in sminos’s words, unknown as maybe on its way', async () => {
    stopped();
    const outcomes = [
      [{ outcome: 'held', words: 'MAWS stopped the session to save memory; it gets this once MAWS runs it again', id: '9e8d7c6b' }, { state: 'held', words: PEERS_COPY.held, reason: 'MAWS stopped the session to save memory; it gets this once MAWS runs it again' }],
      [{ outcome: 'refused', words: 'no send: session 6d000000 does not fill seat work/helper, which holds 6d000000; nothing was recorded', id: null }, { state: 'refused', words: 'no send: session 6d000000 does not fill seat work/helper, which holds 6d000000; nothing was recorded' }],
      [{ outcome: 'unknown', words: 'sminos did not answer in time; the message may already be recorded.', id: null }, { state: 'unknown', words: PEERS_COPY.mayBeOnItsWay }],
    ] as const;
    for (const [answer, sent] of outcomes) {
      const fake = client();
      const sending = sendToPeer(shown(), 'are you there?', undefined, fake.client);
      await settled();
      await fake.reply('peers.wake', answer);
      expect(await sending).toEqual(sent);
    }
  });

  // Past what sminos takes, nothing is asked of main (the wire's bound is in characters, sminos's in UTF-8 bytes): it is
  // refused here, so the person gets the draft back to shorten, not an unknown and a Send again that fails alike.
  it('refuses a message longer than sminos takes before asking main, in characters or in UTF-8 bytes', async () => {
    stopped();
    const fake = client();
    for (const text of ['a'.repeat(65_537), 'é'.repeat(32_769)]) {
      expect(await sendToPeer(shown(), text, undefined, fake.client)).toEqual({ state: 'refused', words: PEERS_COPY.tooLong });
    }
    expect(fake.invoked('peers.wake')).toEqual([]);
  });

  // The closing review's sweep#1: the wake names the conversation this window draws the peer with, its record's engine
  // session as the window holds it, so main sends to none a `/clear` bound the record to before main heard the ask.
  it('names the engine session this window holds for the peer, and asks nothing for a record that holds none', async () => {
    useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' }, engineSessionId: 'eng-before-clear' as never })]]), engine: new Map() });
    const fake = client();
    const sending = sendToPeer(shown(), 'are you there?', undefined, fake.client);
    await settled();
    expect(fake.invoked('peers.wake')).toEqual([{ appSessionId: HELPER, session: 'eng-before-clear', text: 'are you there?' }]);
    await fake.reply('peers.wake', RECORDED);
    await sending;
    useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' }, engineSessionId: null })]]) });
    expect(await sendToPeer(shown(), 'are you there?', undefined, fake.client)).toEqual({ state: 'refused', words: PEERS_COPY.notSent });
    expect(fake.invoked('peers.wake')).toHaveLength(1);
  });

  it('answers unknown, never refused, when main does not answer: the message may already be recorded', async () => {
    stopped();
    const fake = client();
    const sending = sendToPeer(shown(), 'are you there?', undefined, fake.client);
    await settled();
    await fake.fail('peers.wake', 'timeout', 'timeout');
    expect(await sending).toEqual({ state: 'unknown', words: PEERS_COPY.mayBeOnItsWay });
  });

  it('asks main for a receipt by the peer’s target and the message’s id', async () => {
    const fake = fakeClient({ 'peers.receipt': { seen: true } });
    expect(await receiptOf(shown(), 'ebd5fd84', fake.client)).toBe(true);
    expect(fake.invoked('peers.receipt')).toEqual([{ appSessionId: HELPER, id: 'ebd5fd84' }]);
  });
});

describe('no take-over from the panel', () => {
  it('starts no engine for a thread the panel shows running whose process has just ended, and sends by the wake', async () => {
    maws(); // the panel read it running: MAWS had taken it over in its tab
    const shown = peer();
    expect(routeOf(shown)).toEqual({ kind: 'port', thread: true });
    const fake = client();
    const pending = sendToPeer(shown, 'carry on', undefined, fake.client);
    // its process ends while the send reads the queue, with no listing read in between
    useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' } })]]) });
    useSessions.getState().applyStatus({ appSessionId: HELPER, status: status(HELPER, { process: 'exited' }) }, TEST_MACHINE);
    await settled();
    expect(fake.invoked('peers.wake')).toEqual([{ appSessionId: HELPER, session: `eng-${HELPER}`, text: 'carry on' }]); // M4: by the wake, its route now
    await fake.reply('peers.wake', RECORDED);
    expect(await pending).toEqual({ state: 'pending', key: { message: 'ebd5fd84' } });
    expect(launched(fake)).toEqual([]);
  });

  it('starts none for the Send again of a message refused late, after the peer stopped: it goes by the wake', async () => {
    bridged();
    holdPendingSend(HELPER, { writer: 'w', seq: 1 }, 'carry on');
    const line = useLaneA.getState().pendingSends.get(HELPER)![0]!;
    // the bridge went with the process; the record lost its holder
    applyLaneAState(HELPER, laneAState(HELPER, { bridge: 'none' }));
    useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' } })]]) });
    const fake = client();
    const again = sendToPeer(peer(), line.text, line, fake.client);
    await settled();
    await fake.reply('peers.wake', RECORDED);
    expect(await again).toEqual({ state: 'pending', key: { message: 'ebd5fd84' } });
    expect(fake.invoked('peers.wake')).toEqual([{ appSessionId: HELPER, session: `eng-${HELPER}`, text: 'carry on' }]);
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
